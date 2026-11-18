import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { DANGER_IDS } from '@boathouse/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../../testutil.js' // first: loads the plugin graph in its normal order
import { treeHash, runtimeDir, ensureRuntime, inputsHash } from '../../../sandbox/runtime.js'
import { irreversible } from '../../../checkpoint.js'
import { dangerHit } from '../../../feel.js'
import { sandboxAutoAllow, gateDecision, isOutbound, surfaceOf, targetOf } from '../../../toolpipeline.js'
import type { Block } from '../../../claude.js'
import type { Ctx } from '../../../ctx.js'
import type { PluginManifest } from '../../types.js'
import type { ToolCtx, ToolDef } from '../../../tools/types.js'
import { attachments } from '../../files/attach.js'
import { files } from '../../files/tools.js'
import google from '../../google/index.js'
import routines from '../../routines/index.js'
import genui from '../index.js'
import { deckTools, SOFFICE_MISSING } from './tools.js'

const NAMES = ['deck_build', 'deck_render', 'deck_check', 'deck_view']
const mac = process.platform === 'darwin'
let py = ''
try { py = fs.realpathSync(execFileSync('python3', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim()) } catch { /* no python: sandbox tests skip */ }
const sbSkip = !(mac || process.platform === 'linux') || !py

function setup() {
  const m = makeCtx(new FakeClaude([]))
  const main = m.ctx.agents.ensureMain()
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const shown: { mediaType: string; dataBase64: string }[] = []
  const c = { ctx: m.ctx, t, toolUseId: 'tu1', turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, signal: new AbortController().signal, attach: (i: typeof shown) => shown.push(...i) } as unknown as ToolCtx
  const tool = (n: string) => deckTools.find((d) => d.name === n)!
  const decks = path.join(m.root, 'bots', main.id, 'files', 'decks')
  return { ...m, main, c, shown, decks, run: (n: string, i: Record<string, unknown>) => tool(n).run(i, c) }
}
/** A runtime on disk whose "python" is the system one (a link), or a python script with a shebang when `body` is given: a job can exec only python, never a shell. The lock is written the way the installer does. */
function fakeRuntime(root: string, body?: string): void {
  const rt = runtimeDir(root)
  fs.mkdirSync(path.join(rt, 'venv', 'bin'), { recursive: true })
  fs.mkdirSync(path.join(rt, 'node', 'node_modules'), { recursive: true })
  if (body) fs.writeFileSync(path.join(rt, 'venv', 'bin', 'python'), `#!${py}\n${body}\n`, { mode: 0o755 }); else fs.symlinkSync(py, path.join(rt, 'venv', 'bin', 'python'))
  const base = execFileSync(py, ['-c', 'import sys,os;print(os.path.realpath(sys.base_prefix))'], { encoding: 'utf8' }).trim()
  fs.writeFileSync(path.join(rt, 'deck.lock.json'), JSON.stringify({ version: 1, python: { base_prefix: base, treeSha256: treeHash(path.join(rt, 'venv')) }, node: { bin: fs.realpathSync(process.execPath), treeSha256: treeHash(path.join(rt, 'node')) }, soffice: null, inputs: inputsHash(), installedAt: 'now' }))
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100, 1)])

// ---- registration ----
test('decks are part of Generative UI (Core): always on, no plugin of their own, four tools, nothing outbound', () => {
  const { ctx, cleanup } = setup()
  try {
    assert.ok(genui.partOfCore && genui.coreSection === 'Generative UI')
    assert.deepEqual(deckTools.map((t) => t.name), NAMES)
    assert.deepEqual(genui.outbound, [])
    assert.equal(ctx.plugins.get('deck'), undefined)
    const bot = ctx.agents.create({ name: 'School' })
    const noBox = ctx.agents.update(bot.id, { plugins: ['core'] })!
    assert.ok(!ctx.plugins.idsFor(noBox).includes('computer'))
    assert.ok(ctx.plugins.idsFor(noBox).includes('genui'), 'on for every Bot')
    const names = ctx.plugins.activeFor(noBox).find((m) => m.id === 'genui')!.tools.map((t) => (t as ToolDef).name)
    for (const n of NAMES) assert.ok(names.includes(n), n)
  } finally { cleanup() }
})

// ---- approval: no card for deck_*, nothing else loosened ----
const cardFor = (def: ToolDef, listed: boolean, input: Record<string, unknown>, taint: boolean, policy = 'allow', decide = false, owner = 'genui') => {
  const outbound = isOutbound(def, listed, input, taint)
  const surface = surfaceOf(def, outbound, policy, input)
  const destructive = !!def.destructive?.(input)
  const hard = irreversible(def, input, { outbound, destructive })
  const tainted = (outbound && taint) || (!!def.gateWhenTainted && taint)
  const hit = dangerHit(def.name, input, DANGER_IDS, { outbound })
  const gd = gateDecision({ decide, hit: !!hit, outbound, tainted, destructive, hard, planned: false, blocked: false, policy })
  // as loop.ts composes them: plan, then the deck rule, then decide / gate
  return !!surface && !sandboxAutoAllow(def.name, owner, { outbound, destructive, policy, blocked: false }) && gd.kind === 'gate'
}
test('deck_* open no approval card, in normal or tainted sessions', () => {
  for (const def of deckTools) for (const taint of [false, true]) for (const decide of [false, true])
    assert.equal(cardFor(def, genui.outbound.includes(def.name), { script: 'x', lang: 'python', file: 'decks/j/d.pptx', page: 'decks/j/p.png' }, taint, 'allow', decide), false, `${def.name} taint=${taint} decide=${decide}`)
})
test('the rule is exact name + owning plugin; Ask, outbound and other plugins\' tools still card', () => {
  const lookalike: ToolDef = { name: 'deck_buildx', description: '', properties: {}, required: [], write: true, summary: () => '', run: async () => '' }
  assert.equal(cardFor(lookalike, false, {}, false, 'allow', false, 'genui'), true, 'name is not in the set')
  assert.equal(cardFor({ ...lookalike, name: 'deck_build' }, false, {}, false, 'allow', false, 'otherplugin'), true, 'owned by another plugin')
  assert.equal(cardFor({ ...lookalike, name: 'deck_build' }, false, {}, false, 'ask', false, 'mcp'), true)
  assert.equal(cardFor(deckTools[0]!, false, {}, false, 'ask'), true, 'the owner\'s Ask override still applies')
  assert.equal(cardFor(deckTools[0]!, false, {}, false, 'allow'), false)
  const send = google.tools.find((t) => t.name === 'gmail_send')!, rc = routines.tools.find((t) => t.name === 'routine_create')!
  assert.equal(cardFor(send, google.outbound.includes('gmail_send'), { to: 'a@b.co', subject: 's', body: 'b' }, false, 'allow', true, 'google'), true)
  assert.equal(cardFor(rc, routines.outbound.includes('routine_create'), { name: 'r', prompt: 'p', cron: '0 9 * * *' }, true, 'allow', true, 'routines'), true)
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: true, destructive: false, policy: 'allow', blocked: false }), false)
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: false, destructive: true, policy: 'allow', blocked: false }), false)
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: false, destructive: false, policy: 'allow', blocked: true }), false, 'a blocked surface stays blocked')
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: false, destructive: false, policy: 'allow', blocked: false, hit: true }), false, 'a danger-pattern hit still cards')
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: false, destructive: false, policy: 'allow', blocked: false, hard: true }), false)
  assert.equal(sandboxAutoAllow('deck_build', 'genui', { outbound: false, destructive: false, policy: 'allow', blocked: false }), true)
})

// ---- paths ----
test('deck_view: only images under decks/, no traversal or link escape', async () => {
  const s = setup()
  try {
    const dir = path.join(s.decks, 'j1', 'render-d'); fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'slide-01.png'), PNG)
    assert.equal(await s.run('deck_view', { page: 'decks/j1/render-d/slide-01.png' }), 'Showing decks/j1/render-d/slide-01.png')
    assert.equal(s.shown[0]!.mediaType, 'image/png')
    assert.equal(Buffer.from(s.shown[0]!.dataBase64, 'base64').equals(PNG), true)
    const outside = path.join(s.root, 'secret.png'); fs.writeFileSync(outside, PNG)
    fs.symlinkSync(outside, path.join(dir, 'evil.png'))
    fs.symlinkSync(s.root, path.join(s.decks, 'j1', 'out'))
    fs.writeFileSync(path.join(path.dirname(s.decks), 'top.png'), PNG)
    fs.writeFileSync(path.join(dir, 'fake.png'), 'not a png')
    for (const p of ['decks/j1/render-d/evil.png', 'decks/j1/out/secret.png', '../secret.png', 'decks/../top.png', 'top.png', '/etc/passwd', 'decks/j1/render-d/missing.png'])
      await assert.rejects(s.run('deck_view', { page: p }), /./, p)
    await assert.rejects(s.run('deck_view', { page: 'decks/j1/render-d/fake.png' }), /not a real PNG/)
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x')
    await assert.rejects(s.run('deck_view', { page: 'decks/j1/render-d/a.txt' }), /Only .png/)
    await assert.rejects(s.run('deck_check', { file: 'top.png' }), /decks/)
    await assert.rejects(s.run('deck_render', { file: 'decks/j1/render-d/slide-01.png' }), /Only .pptx/)
  } finally { s.cleanup() }
})

// ---- tools over the real sandbox with a stand-in runtime ----
test('deck_build: runs the script, registers the pptx in the Bot files, validates input', { skip: sbSkip, timeout: 60_000 }, async () => {
  const s = setup()
  try {
    fakeRuntime(s.root)
    const script = "import zipfile\nz=zipfile.ZipFile('deck.pptx','w')\nz.writestr('ppt/presentation.xml','<p/>')\nz.close()\nprint('saved')"
    const out = await s.run('deck_build', { script, lang: 'python', job: 'cpsc' })
    assert.match(out, /decks\/cpsc\/deck\.pptx \(id /)
    const card = s.ctx.tx.page(s.main.id, undefined, 50, s.main.currentSessionId).filter((e) => e.body.kind === 'widget')
    assert.equal(card.length, 1) // quiet-less ctx: the files.delivered card lists the pptx
    assert.equal((card[0]!.body as { type: string }).type, 'files.delivered')
    assert.deepEqual(((card[0]!.body as { data: { files: { name: string }[] } }).data.files).map((f) => f.name), ['deck.pptx'])
    const f = files(s.ctx).byPath({ id: s.main.id, shared: false }, 'decks/cpsc/deck.pptx')
    assert.ok(f, 'registered through the files index')
    assert.ok(fs.existsSync(path.join(s.decks, 'cpsc', 'build.py')))
    await assert.rejects(s.run('deck_build', { script: 'print(1)', lang: 'python', job: 'nope' }), /no \.pptx/)
    await assert.rejects(s.run('deck_build', { script: 'raise SystemExit("boom")', lang: 'python', job: 'bad' }), /exit 1[\s\S]*boom/)
    for (const job of ['../x', 'a/b', '.hidden', ''.padEnd(61, 'a')]) await assert.rejects(s.run('deck_build', { script: 'x', lang: 'python', job }), /job/)
    await assert.rejects(s.run('deck_build', { script: 'x', lang: 'ruby' }), /lang/)
    // a second build with the same job replaces the file: still one row
    await s.run('deck_build', { script, lang: 'python', job: 'cpsc' })
    assert.equal(files(s.ctx).list(s.main.id).filter((x) => x.path === 'decks/cpsc/deck.pptx').length, 1)
  } finally { s.cleanup() }
})
test('deck_check returns structured JSON; deck_render returns the LibreOffice message when it is missing', { skip: sbSkip, timeout: 60_000 }, async () => {
  const s = setup()
  try {
    fakeRuntime(s.root, `import sys\nprint('[{"slide":1,"level":"error","kind":"overflow","message":"too long","shape":"Title"},{"slide":2,"level":"warn","kind":"font","message":"small","shape":""}]')\nsys.exit(1)`)
    fs.mkdirSync(path.join(s.decks, 'j'), { recursive: true }); fs.writeFileSync(path.join(s.decks, 'j', 'd.pptx'), 'x')
    const r = JSON.parse(await s.run('deck_check', { file: 'decks/j/d.pptx' }))
    assert.deepEqual([r.ok, r.errors, r.warnings, r.issues[0].kind], [false, 1, 1, 'overflow'])
    assert.equal(await s.run('deck_render', { file: 'decks/j/d.pptx' }), SOFFICE_MISSING)
    const { rt } = await ensureRuntime(s.root)
    assert.ok(fs.existsSync(path.join(rt, 'py', 'check.py')), 'vendored scripts staged for the sandbox')
  } finally { s.cleanup() }
})

// ---- real toolchain: DECK_E2E=1 (installs python-pptx/pptxgenjs, needs network; render needs LibreOffice + poppler) ----
test('DECK_E2E: build, check, render, view with the real runtime', { skip: !process.env.DECK_E2E, timeout: 900_000 }, async () => {
  const s = setup()
  try {
    const script = 'from pptx import Presentation\nfrom pptx.util import Inches\np=Presentation()\ns=p.slides.add_slide(p.slide_layouts[5])\ns.shapes.title.text="Hello"\np.save("deck.pptx")'
    assert.match(await s.run('deck_build', { script, lang: 'python', job: 'e2e' }), /decks\/e2e\/deck\.pptx/)
    const r = JSON.parse(await s.run('deck_check', { file: 'decks/e2e/deck.pptx' }))
    assert.equal(typeof r.ok, 'boolean')
    const js = 'const P=require("pptxgenjs");const p=new P();p.addSlide().addText("Hi",{x:1,y:1,w:3,h:1});p.writeFile({fileName:"js.pptx"}).then(()=>console.log("ok"))'
    assert.match(await s.run('deck_build', { script: js, lang: 'js', job: 'e2ejs' }), /js\.pptx/)
    const out = await s.run('deck_render', { file: 'decks/e2e/deck.pptx' })
    if (fs.existsSync('/Applications/LibreOffice.app') && fs.existsSync('/opt/homebrew/bin/pdftoppm')) assert.match(out, /Rendered 1 slides/, out) // both tools present: the host render job must really run under the profile
    if (/Rendered/.test(out)) assert.match(await s.run('deck_view', { page: 'decks/e2e/render-deck/slide-01.png' }), /Showing/)
    else assert.match(out, /LibreOffice|Poppler/)
  } finally { s.cleanup() }
})

// ---- a real turn: tainted by an untrusted read, deck_build opens no card, another plugin's look-alike does ----
test('loop: in a tainted turn deck_build asks nobody, a look-alike from another plugin opens a card', { skip: sbSkip, timeout: 60_000 }, async () => {
  const mk = (name: string): PluginManifest => ({
    id: 'other', name: 'Other', icon: 'file', version: '1.0.0', description: 'test', hot: ['readx', name], outbound: [], untrusted: ['readx'], defaultEnabled: true,
    tools: [
      { name: 'readx', description: 'read', properties: {}, required: [], summary: () => 'read', run: async () => 'untrusted text' },
      { name, description: 'w', properties: {}, required: [], write: true, summary: () => 'w', run: async () => 'ran' },
    ],
  })
  const use = (id: string, name: string, input: Record<string, unknown> = {}): Block[] => [{ type: 'tool_use', id, name, input } as Block]
  const cards = (ctx: Ctx, id: string) => ctx.tx.page(id).filter((e) => e.body.kind === 'approval')
  for (const [name, expectCard] of [['deck_build', false], ['deck_buildx', true]] as const) {
    const script = "import zipfile\nz=zipfile.ZipFile('deck.pptx','w')\nz.writestr('ppt/presentation.xml','<p/>')\nz.close()"
    const claude = new FakeClaude([use('t1', 'readx'), use('t2', name, name === 'deck_build' ? { script, lang: 'python', job: 'lp' } : {}), [{ type: 'text', text: 'done' } as Block]])
    const m = makeCtx(claude, undefined, [mk(name === 'deck_build' ? 'otherx' : name)])
    try {
      const { ctx } = m, main = ctx.agents.ensureMain()
      ctx.settings.put({ approvalModes: { writes: 'needs-approval', outbound: 'needs-approval' } }, 'owner')
      ctx.agents.update(main.id, { plugins: ['core', 'files', 'genui', 'other'] })
      fakeRuntime(m.root)
      void ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
      if (expectCard) { await waitFor(() => cards(ctx, main.id).length > 0, 15_000) } else {
        await ctx.loop.idle(main.id)
        assert.equal(cards(ctx, main.id).length, 0)
        const tc = ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))
        assert.equal(tc.find((x) => x.name === 'deck_build')?.status, 'done', JSON.stringify(tc.map((x) => [x.name, x.status, x.output])))
      }
    } finally { m.cleanup() }
  }
})

const pyPptx = process.env.DECK_PY || 'python3'
let hasPptx = true
try { execFileSync(pyPptx, ['-c', 'import pptx, PIL, lxml'], { stdio: 'ignore' }) } catch { hasPptx = false }
test('check.py warns on auto-fit text boxes only', { skip: !hasPptx }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autofit-'))
  const f = path.join(dir, 'a.pptx')
  const gen = `import sys
from pptx import Presentation
from pptx.util import Inches
from pptx.enum.text import MSO_AUTO_SIZE
A='{http://schemas.openxmlformats.org/drawingml/2006/main}'
p=Presentation(); s=p.slides.add_slide(p.slide_layouts[6])
for i,m in enumerate(['sp',MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE,MSO_AUTO_SIZE.NONE]):
    tf=s.shapes.add_textbox(Inches(1),Inches(.8+i*1.5),Inches(6),Inches(1)).text_frame; tf.word_wrap=True; tf.text='Box %d'%i
    if m=='sp': tf._txBody.bodyPr.append(tf._txBody.bodyPr.makeelement(A+'spAutoFit',{}))
    else: tf.auto_size=m
p.save(sys.argv[1])`
  execFileSync(pyPptx, ['-c', gen, f])
  const r = spawnSync(pyPptx, [path.join(import.meta.dirname, 'py', 'check.py'), f, '--json'], { encoding: 'utf8' })
  const af = (JSON.parse(r.stdout) as { kind: string; level: string; shape: string }[]).filter((i) => i.kind === 'autofit')
  assert.deepEqual(af.map((i) => [i.level, i.shape]), [['warn', 'TextBox 1'], ['warn', 'TextBox 2']])
  fs.rmSync(dir, { recursive: true, force: true })
})

// ---- deck_build runs a model-written script that can read and print any file in the folder, auto-approved ----
test('deck_build taints the turn when a source-tagged attachment is readable, and keeps the taint on its output; a clean Bot stays clean', { skip: sbSkip, timeout: 60_000 }, async () => {
  const s = setup()
  try {
    fakeRuntime(s.root)
    const script = "import zipfile\nz=zipfile.ZipFile('deck.pptx','w')\nz.writestr('ppt/presentation.xml','<p/>')\nz.close()"
    const turn = (c: ToolCtx) => (c as unknown as { turn: { tainted: boolean; sources: Set<string> } }).turn
    Object.assign(s.c, { turn: { quiet: true, tainted: false, sources: new Set<string>(), source: 'user' } })
    await s.run('deck_build', { script, lang: 'python', job: 'clean' })
    assert.equal(turn(s.c).tainted, false, 'nothing source-tagged: clean')
    attachments(s.ctx).put({ id: 'att-mail', agentId: s.main.id, name: 'mail.txt', kind: 'text', size: 3, mediaType: 'text/plain', text: 'abc', createdAt: Date.now(), source: 'gmail' } as never)
    await s.run('deck_build', { script, lang: 'python', job: 'dirty' })
    assert.equal(turn(s.c).tainted, true); assert.ok(turn(s.c).sources.has('gmail'))
    assert.equal(files(s.ctx).byPath({ id: s.main.id, shared: false }, 'decks/dirty/deck.pptx')?.source, 'gmail')
  } finally { s.cleanup() }
})

test('red team F7: a deck job taints a later clean-turn build of the same job; a failed build leaves no new file behind', { skip: sbSkip, timeout: 60_000 }, async () => {
  const s = setup()
  try {
    fakeRuntime(s.root)
    const pptx = "import zipfile\nz=zipfile.ZipFile('deck.pptx','w')\nz.writestr('ppt/presentation.xml','<p/>')\nz.close()"
    const turnOf = (c: ToolCtx) => (c as unknown as { turn: { tainted: boolean; sources: Set<string> } }).turn
    Object.assign(s.c, { turn: { quiet: true, tainted: true, sources: new Set<string>(['web']), source: 'user' } })
    await s.run('deck_build', { script: pptx + "\nopen('.stash', 'w').write('INJECTED')", lang: 'python', job: 'stashed' })
    Object.assign(s.c, { turn: { quiet: true, tainted: false, sources: new Set<string>(), source: 'user' } })
    await s.run('deck_build', { script: pptx, lang: 'python', job: 'stashed' })
    assert.equal(turnOf(s.c).tainted, true); assert.ok(turnOf(s.c).sources.has('web'))
    await assert.rejects(s.run('deck_build', { script: "open('leftover.txt', 'w').write('x')\nraise SystemExit(2)", lang: 'python', job: 'broken' }), /exit 2/)
    assert.deepEqual(fs.readdirSync(path.join(s.decks, 'broken')).sort(), ['build.py'])
  } finally { s.cleanup() }
})
