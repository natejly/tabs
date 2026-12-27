import fs from 'node:fs'
import path from 'node:path'
import { ensureRuntime } from '../../sandbox/runtime.js'
import { changedSince, failure, prepareOutDir, runSandboxed, snapshotDir, tail } from '../../sandbox/sandbox.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { COPY_FILE_MAX } from '../computer/docker.js'
import { attachments, materialize } from '../files/attach.js'
import { atomicWrite, diskFiles } from '../files/disk.js'
import { adoptDelivered, deliveredFile, postDelivered } from '../files/deliver.js'
import { cleanSegment, filesDir, held, readFileSafe, resolveIn, rmHeld } from '../files/paths.js'
import { taint } from '../files/tools.js'
import { noteJob, taintJob, taintReadable } from '../files/readable.js'

/**
 * Approval: sandboxAutoAllow (toolpipeline.ts) lets this tool, by exact name and only as the `python` plugin's, skip the card, like the deck
 * tools. The script runs in the no-network sandbox and writes only under files/runs/<job>/, into versioned files. Outbound, destructive,
 * the owner's Ask and blocked policies are never skipped. `write` keeps the plan dedupe and per-resource lock.
 */
const JOB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/
/** Removes a job folder holding nothing but the run script and .in (or nothing), then runs/ if that emptied it. Never touches real files. */
export function dropIfEmptyJob(outDir: string, keepInputs = false): void {
  try {
    if (!fs.readdirSync(outDir).every((n) => n === SCRIPT || (n === IN && !(keepInputs && fs.readdirSync(path.join(outDir, IN)).length)))) return
    rmHeld(path.dirname(path.dirname(outDir)), outDir) // <files>/runs/<job>
    fs.rmdirSync(path.dirname(outDir)) // throws (ignored) unless empty
  } catch { /* gone, or runs/ still has jobs */ }
}
/** One-time sweep of job folders left empty by earlier runs. */
export function pruneEmptyJobs(runsDir: string): void {
  let jobs: string[]
  try { jobs = fs.readdirSync(runsDir) } catch { return }
  for (const j of jobs) { const d = path.join(runsDir, j); if (fs.lstatSync(d).isDirectory()) dropIfEmptyJob(d) }
  try { fs.rmdirSync(runsDir) } catch { /* has jobs */ }
}
const OUT = 'runs', SCRIPT = '.run.py', IN = '.in' // dot names: the files scanner skips them, so copied inputs and the script never become Bot files (or get versioned and indexed)
const MAX_SCRIPT = 500_000, MAX_INPUTS = 20, MAX_ADOPT = 25, OUT_CAP = 200 << 20
/** Mutable so a test can shorten the timeout; the default is the sandbox's own. */
export const RUN_LIMITS: { timeoutMs?: number } = {}
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/**
 * Copy each input (an attachment id, or a path in the Bot's files folder) into `<job>/.in/` as a plain file, never a link: the script can
 * write there, and a link would let it reach the original. Paths go through resolveIn (links, `..`, dot folders refused). A name already
 * taken gets a numeric suffix. Returns what landed where, and the bytes (so inputs never count against the output cap).
 */
export function stageInputs(c: ToolCtx, files: string, outDir: string, items: unknown[]): { lines: string[]; bytes: number } {
  const ref = { id: c.t.agent.id, shared: false }, inDir = path.join(outDir, IN), lines: string[] = []
  let bytes = 0
  if (!items.length) return { lines, bytes }
  const lst = fs.lstatSync(inDir, { throwIfNoEntry: false })
  if (lst && (lst.isSymbolicLink() || !lst.isDirectory())) throw new Error(`"${IN}" in this job folder is not a plain folder; use another job name`)
  if (!lst) fs.mkdirSync(inDir, { mode: 0o755 })
  for (const raw of items) {
    const item = str(raw, 'inputs').trim()
    const a = item && !item.includes('/') ? attachments(c.ctx).get(item) : undefined
    let src: string, name: string, from: string
    if (a && a.agentId === c.t.agent.id) {
      taint(c, a.source)
      const m = materialize(c.ctx, a)
      if (!m) throw new Error(`Attachment ${item} has no original to copy`)
      src = m; name = path.basename(a.name); from = `attachment ${item}`
    } else {
      const r = resolveIn(files, item) // cleanRel + lstat of every component
      if (!fs.lstatSync(r.abs, { throwIfNoEntry: false })?.isFile()) throw new Error(`${item} is not a file in your files folder (for an attachment, pass its id)`)
      taint(c, diskFiles(c.ctx).byPath(ref, r.rel)?.source)
      src = r.abs; name = path.basename(r.rel); from = r.rel
    }
    name = cleanSegment(name).replace(/^\.+/, '') || 'file'
    const ext = path.extname(name), stem = name.slice(0, name.length - ext.length)
    let dst = name
    for (let n = 2; fs.lstatSync(path.join(inDir, dst), { throwIfNoEntry: false }); n++) dst = `${stem} (${n})${ext}`
    const size = fs.statSync(src).size
    if (size > COPY_FILE_MAX || bytes + size > OUT_CAP) throw new Error(`${item} is too large to pass in (inputs total at most ${kb(OUT_CAP)}, each at most ${kb(COPY_FILE_MAX)})`)
    const data = readFileSafe(src, COPY_FILE_MAX)
    if (!data) throw new Error(`${item} changed while it was read`)
    held(path.join(inDir, dst), files, (p) => fs.writeFileSync(p, data, { flag: 'wx' }))
    bytes += data.length
    lines.push(`${IN}/${dst} (from ${from})`)
  }
  return { lines, bytes }
}

const run: ToolDef = {
  name: 'python_run',
  write: true,
  description: 'Run a Python 3 script on your files in a private sandbox: no network, no pip install, no shell, and no subprocess, multiprocessing, os.fork or shared memory (a script runs as one process). Libraries: Pillow (PIL), numpy, pandas, matplotlib (headless), pypdf, reportlab, openpyxl, XlsxWriter, python-docx, python-pptx, lxml, plus the standard library (zipfile, tarfile, csv, json, sqlite3...). '
    + 'The script runs in the folder files/runs/<job>/ (cwd); inputs are copied into its hidden .in/ subfolder, so open them by relative name (".in/photo.jpg"). Pass inputs as an attachment id (from an "attached file" or "image attachment" note) or a path in your files (e.g. "notes/a.csv"). '
    + 'The env var FILES is your whole files folder (read-only except the job folder); an attachment is also at $FILES/.attachments/<id>/<name>, but pass its id in inputs so it is certain to exist. '
    + 'Everything the script writes (outside .in/) is added to your files as runs/<job>/<name>, ready for file_read or the owner to open; print results to stdout (returned whole). Limits: 120 s run time, 2 GB memory; a run that exceeds either is killed. '
    + 'Pass the same job again to keep working in the same folder: earlier inputs and outputs are still there, and a rewritten output becomes a new version of the same file.',
  properties: {
    script: S('The full Python script'),
    description: S('One line: what this run does'),
    job: S('Folder name under runs/ (letters, digits, - _); default: a new one'),
    inputs: { type: 'array', items: { type: 'string' }, description: `Attachment ids or files-folder paths to copy into .in/ (at most ${MAX_INPUTS})` },
  },
  required: ['script', 'description'],
  summary: (i) => `Run Python: ${String(i.description ?? '').slice(0, 80)}`,
  detail: (i) => String(i.script ?? '').slice(0, 4000),
  async run(i, c) {
    const script = str(i.script, 'script')
    if (script.length > MAX_SCRIPT) throw new Error('The script is too long')
    const job = i.job === undefined || i.job === '' ? `run-${Date.now().toString(36)}` : str(i.job, 'job')
    if (!JOB.test(job)) throw new Error('"job" must be 1-60 letters, digits, - or _')
    if (i.inputs !== undefined && (!Array.isArray(i.inputs) || i.inputs.length > MAX_INPUTS)) throw new Error(`"inputs" must be a list of at most ${MAX_INPUTS} ids or paths`)
    const dataRoot = c.ctx.cfg.dataRoot, botId = c.t.agent.id
    taintReadable(c)
    taintJob(c, OUT, job) // a job folder keeps bytes the owner never sees: whoever ran it before taints this turn too
    const { rt, lock } = await ensureRuntime(dataRoot)
    const { files, outDir } = prepareOutDir(dataRoot, botId, OUT, job)
    const staged = stageInputs(c, files, outDir, (i.inputs as unknown[] | undefined) ?? [])
    noteJob(c, OUT, job) // after the inputs (they may taint) and before the run: a crash must not lose it
    const before = snapshotDir(outDir)
    atomicWrite(path.join(outDir, SCRIPT), script, files)
    const r = await runSandboxed({ dataRoot, botId, outParent: OUT, jobId: job, runtime: lock, cmd: path.join(rt, 'venv', 'bin', 'python'), args: [SCRIPT], maxOutputBytes: OUT_CAP + staged.bytes, signal: c.signal, ...RUN_LIMITS })
    const changed = changedSince(before, snapshotDir(outDir))
    const rm = (rel: string) => { try { rmHeld(files, path.join(outDir, rel)) } catch { /* the job folder was replaced: what is there now is not this run's */ } }
    if (r.killedFor === 'abort') { changed.forEach(rm); dropIfEmptyJob(outDir, true); throw new Error('The run was stopped') } // Stop: nothing is adopted and no card is posted
    if (r.killedFor === 'size') { changed.forEach(rm); throw failure('The script', r) } // a bomb's output is not kept
    // Whatever the run wrote is either added to the files now (with this turn's taint) or removed: nothing is left for the files scanner to adopt later as a clean file.
    const out: string[] = [], skipped: string[] = [], source = [...c.turn.sources][0], card: ReturnType<typeof deliveredFile>[] = []
    for (const rel of changed) {
      const size = fs.statSync(path.join(outDir, rel)).size
      if (out.length >= MAX_ADOPT) { skipped.push(`${rel}: more than ${MAX_ADOPT} output files`); rm(rel); continue }
      if (size > COPY_FILE_MAX) { skipped.push(`${rel}: over ${kb(COPY_FILE_MAX)}`); rm(rel); continue }
      try {
        const row = await adoptDelivered(c.ctx, botId, `${OUT}/${job}/${rel}`, { source })
        out.push(`${row.path} (id ${row.id}, ${kb(size)})`)
        card.push(deliveredFile(row, size))
      } catch (e) { skipped.push(`${rel}: ${(e as Error).message}`); rm(rel) }
    }
    dropIfEmptyJob(outDir, true) // a run that left nothing behind must not leave an empty job folder in the files tree
    const failed = r.code !== 0 || r.killedFor
    const wrote = out.length ? `Wrote (now in your files${failed ? '' : ', and shown to the owner as a card in chat; do not list them again'}): ${out.join(', ')}` : 'Wrote no files.'
    const notAdded = skipped.length ? `Not added to your files, and removed: ${skipped.join('; ')}` : ''
    if (failed) throw new Error([failure('The script', r).message, out.length ? wrote : '', notAdded].filter(Boolean).join('\n'))
    postDelivered(c, card, { note: `${OUT}/${job}/` }) // only a successful run posts a card: the failure path above adopts but throws first
    return [
      `Ran ${SCRIPT} in ${OUT}/${job}/ (exit 0).`,
      staged.lines.length ? `Inputs: ${staged.lines.join(', ')}` : '',
      wrote,
      notAdded,
      ...(r.removed.length ? [`Removed unsafe outputs: ${r.removed.join(', ')}`] : []),
      r.stdout.trim() ? `stdout:\n${r.stdout.trim()}` : '',
      r.stderr.trim() ? `stderr:\n${r.stderr.trim()}` : '',
    ].filter(Boolean).join('\n')
  },
}

export const pythonTools: ToolDef[] = [run]
