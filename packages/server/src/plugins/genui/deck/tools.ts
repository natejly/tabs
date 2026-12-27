import fs from 'node:fs'
import path from 'node:path'
import { ensureRuntime, runtimeDir } from '../../../sandbox/runtime.js'
import { changedSince, failure, prepareOutDir, runSandboxed, snapshotDir, tail } from '../../../sandbox/sandbox.js'
import { resourcePath } from '../../../resources.js'
import { S, str, type ToolCtx, type ToolDef } from '../../../tools/types.js'
import { atomicWrite } from '../../files/disk.js'
import { adoptDelivered, deliveredFile, postDelivered, unreadNote } from '../../files/deliver.js'
import { noteJob, taintJob, taintReadable } from '../../files/readable.js'
import { cleanRel, filesDir, readFileSafe } from '../../files/paths.js'

/**
 * Approval: deckAutoAllow (toolpipeline.ts) lets these four tools, by exact name and only as the `deck` plugin's, skip the card. They run
 * in the no-network deck sandbox and write only under files/decks/<job>/, into versioned files. Outbound, destructive, the owner's Ask
 * and blocked policies are never skipped. The build, render and check tools keep `write` so the plan dedupe and per-resource lock apply.
 */
const JOB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/
const MAX_SCRIPT = 500_000, MAX_IMAGE = 5 * 1024 * 1024
const real = fs.realpathSync.native
// The vendored render/check scripts: beside this file from source, in Resources/deck/py when packaged (the server is one bundle there).
const DECK_PY = process.env.BOATHOUSE_RESOURCES ? resourcePath('deck', 'py') : path.join(import.meta.dirname, 'py')
export const SOFFICE_MISSING = 'LibreOffice not installed; install it from libreoffice.org to render decks'
const OUT = 'decks'

const botOf = (c: ToolCtx) => ({ dataRoot: c.ctx.cfg.dataRoot, botId: c.t.agent.id })
const decksRoot = (c: ToolCtx) => { const { dataRoot, botId } = botOf(c); return { files: real(filesDir(real(dataRoot), { id: botId, shared: false })) } }

/** A path the Bot gave, resolved (links followed) to a real file under files/decks/<job>/. Anything else, including a link out, is refused. */
export function deckPath(c: ToolCtx, input: unknown): { abs: string; rel: string; job: string; files: string } {
  const { files } = decksRoot(c), rel = cleanRel(input)
  let abs: string
  try { abs = real(path.join(files, rel)) } catch { throw new Error(`${rel} does not exist`) }
  const parts = path.relative(files, abs).split(path.sep)
  if (parts[0] !== 'decks' || parts.length < 3 || !JOB.test(parts[1]!)) throw new Error('Only files under decks/<job>/ in your files folder can be used here')
  return { abs, rel: parts.join('/'), job: parts[1]!, files }
}

/** Fresh copies of the vendored scripts in the runtime dir (readable in the sandbox, rewritten each call so nothing there persists). */
function stageScripts(dataRoot: string): string {
  const dir = path.join(real(runtimeDir(dataRoot)), 'py')
  fs.mkdirSync(dir, { recursive: true })
  for (const f of ['render.py', 'grid.py', 'check.py']) atomicWrite(path.join(dir, f), fs.readFileSync(path.join(DECK_PY, f)))
  return dir
}
const python = (rt: string) => path.join(rt, 'venv', 'bin', 'python')

function pdftoppm(): string | null {
  for (const d of [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) { try { return real(path.join(d, 'pdftoppm')) } catch { /* next */ } }
  return null
}

const build: ToolDef = {
  name: 'deck_build',
  write: true,
  description: 'Build a .pptx deck by running your generator script in a private no-network sandbox. Python: python-pptx (`from pptx import Presentation`); js: pptxgenjs (`const pptxgen = require("pptxgenjs")`, CommonJS). Save the deck into the current directory (e.g. prs.save("deck.pptx")). It lands in your files under decks/<job>/. Then deck_check and deck_render.',
  properties: { script: S('The full generator script'), lang: { type: 'string', enum: ['python', 'js'] }, job: S('Folder name under decks/ (letters, digits, - _); default: a new one') },
  required: ['script', 'lang'],
  summary: (i) => `Build deck${i.job ? ` ${i.job}` : ''}`,
  detail: (i) => String(i.script ?? '').slice(0, 4000),
  async run(i, c) {
    const script = str(i.script, 'script'), js = i.lang === 'js'
    if (!js && i.lang !== 'python') throw new Error('"lang" must be "python" or "js"')
    if (script.length > MAX_SCRIPT) throw new Error('The script is too long')
    const job = i.job === undefined || i.job === '' ? `deck-${Date.now().toString(36)}` : str(i.job, 'job')
    if (!JOB.test(job)) throw new Error('"job" must be 1-60 letters, digits, - or _')
    const { dataRoot, botId } = botOf(c)
    taintReadable(c) // the script can read and print any file in the folder, and deck_build is auto-approved
    taintJob(c, OUT, job)
    noteJob(c, OUT, job)
    const { rt, lock } = await ensureRuntime(dataRoot)
    const { files, outDir } = prepareOutDir(dataRoot, botId, OUT, job)
    const file = path.join(outDir, js ? 'build.cjs' : 'build.py')
    const before = snapshotDir(outDir)
    atomicWrite(file, script, files)
    const r = await runSandboxed({ dataRoot, botId, outParent: OUT, jobId: job, runtime: lock, cmd: js ? lock.node.bin : python(rt), args: [file], signal: c.signal })
    const made = changedSince(before, snapshotDir(outDir)).filter((n) => !n.includes('/') && /\.pptx$/i.test(n)) // a .pptx left by an earlier build does not count
    if (r.killedFor === 'abort') { for (const rel of changedSince(before, snapshotDir(outDir))) if (!before.has(rel) && rel !== path.basename(file)) fs.rmSync(path.join(outDir, rel), { force: true }); throw new Error('The build was stopped') }
    if (r.code !== 0 || r.killedFor || !made.length) {
      // A failed build leaves nothing new for the files scanner to adopt later as a clean file (the script itself stays).
      for (const rel of changedSince(before, snapshotDir(outDir))) if (!before.has(rel) && rel !== path.basename(file)) fs.rmSync(path.join(outDir, rel), { force: true })
    }
    if (r.code !== 0 || r.killedFor || !made.length) throw r.code === 0 && !r.killedFor ? new Error(`The script ran but saved no .pptx in its current directory.\n${tail(r.stdout)}`) : failure('The build', r)
    const rows = []
    for (const n of made) rows.push(await adoptDelivered(c.ctx, botId, `decks/${job}/${n}`, { source: [...c.turn.sources][0] }))
    postDelivered(c, rows.map((f) => deliveredFile(f)), { note: `${OUT}/${job}/` })
    return `Built ${rows.map((f) => `${f.path} (id ${f.id})`).join(', ')} (shown to the owner as a card in chat; do not list them again)${rows.map(unreadNote).filter(Boolean).map((n) => `. ${n}`).join('')}${r.removed.length ? `. Removed unsafe outputs: ${r.removed.join(', ')}` : ''}${r.stdout.trim() ? `\n${tail(r.stdout, 500)}` : ''}`
  },
}

const render: ToolDef = {
  name: 'deck_render',
  write: true,
  description: 'Render a built deck to one PNG per slide plus a contact grid (LibreOffice, in the sandbox). Returns the image paths; look at them with deck_view.',
  properties: { file: S('The deck, e.g. decks/<job>/deck.pptx') },
  required: ['file'],
  summary: (i) => `Render ${i.file}`,
  async run(i, c) {
    const d = deckPath(c, i.file)
    if (!/\.pptx$/i.test(d.abs)) throw new Error('Only .pptx decks can be rendered')
    const { dataRoot, botId } = botOf(c)
    const { rt, lock } = await ensureRuntime(dataRoot)
    if (!lock.soffice) return SOFFICE_MISSING
    const pdf = pdftoppm()
    if (!pdf) return 'Poppler (pdftoppm) is not installed; install it (brew install poppler) to render decks'
    const out = path.join(prepareOutDir(dataRoot, botId, OUT, d.job).outDir, `render-${path.basename(d.abs, path.extname(d.abs))}`)
    const r = await runSandboxed({ dataRoot, botId, outParent: OUT, jobId: d.job, runtime: lock, cmd: python(rt), args: [path.join(stageScripts(dataRoot), 'render.py'), d.abs, out, '--soffice', lock.soffice!.path, '--pdftoppm', pdf], timeoutMs: 240_000, host: { exec: [lock.soffice!.root, pdf] } }) // host-authored render: it forks LibreOffice and pdftoppm, which a script job may not
    if (r.code !== 0 || r.killedFor) throw failure('Rendering', r)
    const pages = r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(d.files + path.sep)).map((l) => path.relative(d.files, l).split(path.sep).join('/'))
    return `Rendered ${Math.max(0, pages.length - 1)} slides. Pages (the last is the contact grid): ${pages.join(', ')}. See them with deck_view.`
  },
}

const check: ToolDef = {
  name: 'deck_check',
  write: true,
  description: 'Lint a built deck for layout defects (text overflow, overlapping shapes, stretched images, small fonts, low contrast, auto-fit text boxes). Returns JSON: {ok, errors, warnings, issues:[{slide, level, kind, message, shape}]}. Fix errors and rebuild.',
  properties: { file: S('The deck, e.g. decks/<job>/deck.pptx') },
  required: ['file'],
  summary: (i) => `Check ${i.file}`,
  async run(i, c) {
    const d = deckPath(c, i.file)
    if (!/\.pptx$/i.test(d.abs)) throw new Error('Only .pptx decks can be checked')
    const { dataRoot, botId } = botOf(c)
    const { rt, lock } = await ensureRuntime(dataRoot)
    const r = await runSandboxed({ dataRoot, botId, outParent: OUT, jobId: d.job, runtime: lock, cmd: python(rt), args: [path.join(stageScripts(dataRoot), 'check.py'), d.abs, '--json'], timeoutMs: 90_000 })
    let issues: { level: string }[]
    try { issues = JSON.parse(r.stdout) } catch { throw failure('The check', r) }
    if (!Array.isArray(issues) || r.killedFor) throw failure('The check', r)
    const errors = issues.filter((x) => x.level === 'error').length
    return JSON.stringify({ ok: errors === 0, errors, warnings: issues.filter((x) => x.level === 'warn').length, issues })
  },
}

const view: ToolDef = {
  name: 'deck_view',
  description: 'Look at a rendered slide image (a PNG path from deck_render, e.g. decks/<job>/render-deck/slide-01.png, or its grid.png). Use it to check your own visual work.',
  properties: { page: S('Image path from deck_render (.png, .jpg or .jpeg, up to 5 MB)') },
  required: ['page'],
  readOnly: true,
  summary: (i) => `View ${i.page}`,
  async run(i, c) {
    const d = deckPath(c, i.page)
    const mediaType = /\.png$/i.test(d.abs) ? 'image/png' : /\.jpe?g$/i.test(d.abs) ? 'image/jpeg' : undefined
    if (!mediaType) throw new Error('Only .png, .jpg and .jpeg files can be viewed')
    if (!c.attach) throw new Error('Images cannot be shown in this context')
    const buf = readFileSafe(d.abs, MAX_IMAGE)
    if (!buf) throw new Error(`${d.rel} cannot be read (missing, not a plain file, or over 5 MB)`)
    const magic = mediaType === 'image/png' ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8, 0xff]
    if (!magic.every((b, k) => buf[k] === b)) throw new Error(`${d.rel} is not a real ${mediaType === 'image/png' ? 'PNG' : 'JPEG'} image`)
    c.attach([{ mediaType, dataBase64: buf.toString('base64') }])
    return `Showing ${d.rel}`
  },
}

export const deckTools: ToolDef[] = [build, render, check, view]
