import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DeckIntegrityError, ensureDeckRuntime, fileHash, treeHash, verifyDeckRuntime, deckRuntimeDir, type DeckLock, type DeckDeps } from './runtime.js'
import { prepareOutDir, runSandboxed } from './sandbox.js'

// The runner's file timeout sends SIGTERM; without this the 'exit' hook that reaps sandbox groups wouldn't run.
process.once('SIGTERM', () => process.exit(143))

const mac = process.platform === 'darwin'
const tmpRoot = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deck-test-')))
let py = '', base = ''
try {
  py = fs.realpathSync(execFileSync('python3', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim())
  base = execFileSync(py, ['-c', 'import sys,os;print(os.path.realpath(sys.base_prefix))'], { encoding: 'utf8' }).trim()
} catch { /* no python: sandbox tests skip */ }
const sbSkip = !(mac || process.platform === 'linux') || !py

/** A tiny runtime on disk whose python is the system one; lock written the same way the installer does. */
function fakeRuntime(dataRoot: string, soffice: DeckLock['soffice'] = null): DeckLock {
  const rt = deckRuntimeDir(dataRoot)
  fs.mkdirSync(path.join(rt, 'venv', 'bin'), { recursive: true })
  fs.mkdirSync(path.join(rt, 'node', 'node_modules'), { recursive: true })
  fs.writeFileSync(path.join(rt, 'venv', 'pyvenv.cfg'), 'home = x\n')
  fs.writeFileSync(path.join(rt, 'node', 'node_modules', 'a.js'), '1')
  fs.symlinkSync('../pyvenv.cfg', path.join(rt, 'venv', 'bin', 'link'))
  const lock: DeckLock = { version: 1, python: { base_prefix: base, treeSha256: treeHash(path.join(rt, 'venv')) }, node: { bin: fs.realpathSync(process.execPath), treeSha256: treeHash(path.join(rt, 'node')) }, soffice, installedAt: 'now' }
  fs.writeFileSync(path.join(rt, 'deck.lock.json'), JSON.stringify(lock))
  return lock
}
const rtOf = (root: string) => deckRuntimeDir(root)
const sb = (root: string, lock: DeckLock, args: string[], extra: Partial<Parameters<typeof runSandboxed>[0]> = {}) =>
  runSandboxed({ dataRoot: root, botId: 'b1', jobId: 'j1', runtime: lock, cmd: py, args, ...extra })

test('ids and links are refused', () => {
  const root = tmpRoot()
  assert.throws(() => prepareOutDir(root, '../x', 'j'), /Bad Bot id/)
  assert.throws(() => prepareOutDir(root, 'b', 'a/b'), /Bad job id/)
  assert.throws(() => prepareOutDir(root, 'b', '..'), /Bad job id/)
  const { outDir } = prepareOutDir(root, 'b', 'j')
  assert.ok(fs.statSync(outDir).isDirectory())
  const evil = tmpRoot()
  fs.rmSync(path.join(root, 'bots', 'b', 'files', 'decks'), { recursive: true })
  fs.symlinkSync(evil, path.join(root, 'bots', 'b', 'files', 'decks'))
  assert.throws(() => prepareOutDir(root, 'b', 'j'), /link/)
  const root2 = tmpRoot()
  fs.mkdirSync(path.join(root2, 'bots', 'b'), { recursive: true })
  fs.symlinkSync(evil, path.join(root2, 'bots', 'b', 'files'))
  assert.throws(() => prepareOutDir(root2, 'b', 'j'), /link/)
})

test('integrity: sound, tampered, missing lock, soffice mismatch', () => {
  const root = tmpRoot()
  const lock = fakeRuntime(root)
  assert.deepEqual(verifyDeckRuntime(rtOf(root)).python, lock.python)
  fs.writeFileSync(path.join(rtOf(root), 'node', 'node_modules', 'a.js'), '2')
  assert.throws(() => verifyDeckRuntime(rtOf(root)), DeckIntegrityError)
  fs.writeFileSync(path.join(rtOf(root), 'node', 'node_modules', 'a.js'), '1')
  fs.writeFileSync(path.join(rtOf(root), 'venv', 'extra.py'), 'x')
  assert.throws(() => verifyDeckRuntime(rtOf(root)), DeckIntegrityError)
  fs.rmSync(path.join(rtOf(root), 'venv', 'extra.py'))
  fs.mkdirSync(path.join(rtOf(root), 'venv', '__pycache__')); fs.writeFileSync(path.join(rtOf(root), 'venv', '__pycache__', 'x.pyc'), 'b')
  verifyDeckRuntime(rtOf(root)) // bytecode is ignored
  fs.rmSync(path.join(rtOf(root), 'deck.lock.json'))
  assert.throws(() => verifyDeckRuntime(rtOf(root)), DeckIntegrityError)
  fs.writeFileSync(path.join(rtOf(root), 'deck.lock.json'), '{not json')
  assert.throws(() => verifyDeckRuntime(rtOf(root)), DeckIntegrityError)

  const root2 = tmpRoot(), fake = path.join(root2, 'soffice')
  fs.writeFileSync(fake, 'bin')
  fakeRuntime(root2, { path: fake, root: root2, version: '1', sha256: fileHash(fake) })
  verifyDeckRuntime(rtOf(root2))
  fs.writeFileSync(fake, 'evil')
  assert.throws(() => verifyDeckRuntime(rtOf(root2)), /LibreOffice changed/)
})

function mockDeps(calls: string[][], extra: Partial<DeckDeps> = {}): DeckDeps {
  return {
    which: (n) => `/fake/${n}`,
    findSoffice: () => null,
    exec: async (cmd, args, o) => {
      calls.push([path.basename(cmd), ...args])
      await new Promise((r) => setTimeout(r, 20))
      if (args[0] === '-m' && args[1] === 'venv') { fs.mkdirSync(path.join(args[2], 'bin'), { recursive: true }); fs.writeFileSync(path.join(args[2], 'pyvenv.cfg'), 'v') }
      if (args[0] === 'install') fs.writeFileSync(path.join(cmd, '..', '..', 'lib.py'), 'pptx')
      if (args[0] === 'ci') fs.mkdirSync(path.join(o.cwd!, 'node_modules'), { recursive: true })
      if (args[0] === '-c') return { stdout: `${base}\n` }
      return { stdout: '' }
    },
    ...extra,
  }
}
test('installer: lock written, one install for concurrent callers, soffice null', async () => {
  const root = tmpRoot(), calls: string[][] = []
  // process.execPath gives a real file for realpath of the fake node
  const deps = mockDeps(calls, { which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) })
  const [a, b] = await Promise.all([ensureDeckRuntime(root, deps), ensureDeckRuntime(root, deps)])
  assert.equal(a.rt, b.rt)
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1)
  assert.ok(calls.some((c) => c.includes('--require-hashes') && c.includes('--no-deps') && c.includes('--only-binary=:all:')))
  assert.ok(calls.some((c) => c[1] === 'ci' && c.includes('--ignore-scripts')))
  assert.equal(a.lock.soffice, null)
  assert.ok(fs.existsSync(path.join(a.rt, 'node', 'package-lock.json')))
  assert.deepEqual(fs.readdirSync(path.dirname(a.rt)), ['deck'], 'staging dir renamed away')
  await ensureDeckRuntime(root, deps)
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1, 'later calls only verify')
})
test('installer: failure leaves no runtime dir; soffice recorded when present', async () => {
  const root = tmpRoot()
  const bad = mockDeps([], { exec: async (_c, a) => { if (a[0] === 'ci') throw new Error('network down'); return { stdout: '' } }, which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) })
  await assert.rejects(ensureDeckRuntime(root, bad), /network down/)
  assert.deepEqual(fs.readdirSync(path.join(root, 'runtimes')), [])
  const fake = path.join(root, 'soffice'); fs.writeFileSync(fake, 'bin')
  const { lock } = await ensureDeckRuntime(root, mockDeps([], { findSoffice: () => fake, which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) }))
  assert.equal(lock.soffice?.sha256, fileHash(fake))
})

test('sandbox: confinement', { skip: sbSkip || !mac }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const secret = tmpRoot(), sf = path.join(secret, 'secret.txt'); fs.writeFileSync(sf, 'shh')
  const files = path.join(root, 'bots', 'b1', 'files'); fs.mkdirSync(files, { recursive: true })
  const home = path.join(os.homedir(), `.deck-test-${process.pid}`)
  const code = `
import os,sys
def w(p):
    try: open(p,'w').write('x'); return 'W'
    except Exception: return 'no'
def r(p):
    try: open(p).read(); return 'R'
    except Exception: return 'no'
out=sys.argv[1]
print(w(sys.argv[2]), w(os.path.join(os.environ['HOME'],'t')), w(sys.argv[3]), w(os.path.join(out,'o.txt')), w(os.path.join(os.environ['TMPDIR'],'t')), r(sys.argv[4]), r(os.path.join(sys.argv[5],'ws.txt')))
os.symlink(sys.argv[4], os.path.join(out,'evil'))
os.link(os.path.join(out,'o.txt'), os.path.join(out,'hard'))
`
  fs.writeFileSync(path.join(files, 'ws.txt'), 'bot file')
  const r = await sb(root, lock, ['-c', code, path.join(files, 'decks', 'j1'), path.join(files, 'rootfile.txt'), home, sf, files])
  const outDir = path.join(files, 'decks', 'j1')
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.stdout.trim(), 'no W no W W no R', r.stderr) // root file, $HOME, real home, outDir, tmp, secret, workspace read
  assert.ok(!fs.existsSync(home) && !fs.existsSync(path.join(files, 'rootfile.txt')))
  assert.ok(r.removed.includes('evil'))
  assert.ok(!fs.existsSync(path.join(outDir, 'evil')) && !fs.existsSync(path.join(outDir, 'hard')))
  assert.ok(fs.existsSync(path.join(outDir, 'o.txt')))
})

test('sandbox: network is denied', { skip: sbSkip || !mac }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const s = await sb(root, lock, ['-c', 'import socket\ntry:\n  socket.create_connection(("1.1.1.1",80),3); print("CONNECTED")\nexcept Exception as e: print("blocked")'])
  assert.equal(s.stdout.trim(), 'blocked', s.stderr)
  const c = await runSandboxed({ dataRoot: root, botId: 'b1', jobId: 'j2', runtime: lock, cmd: '/usr/bin/curl', args: ['-sS', '--max-time', '5', 'https://example.com'] })
  assert.notEqual(c.code, 0)
})

test('sandbox: no DNS, no HTTPS', { skip: sbSkip || !mac }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const g = await sb(root, lock, ['-c', 'import socket;socket.getaddrinfo("example.com", 443)'])
  assert.notEqual(g.code, 0, 'getaddrinfo must fail (mDNSResponder/XPC closed)')
  const u = await sb(root, lock, ['-c', 'import urllib.request;urllib.request.urlopen("https://example.com", timeout=5)'])
  assert.notEqual(u.code, 0)
  const n = await runSandboxed({ dataRoot: root, botId: 'b1', jobId: 'j2', runtime: lock, cmd: fs.realpathSync(process.execPath), args: ['-e', 'require("dns").lookup("example.com",(e)=>process.exit(e?7:0))'] })
  assert.equal(n.code, 7, n.stderr)
  // launchservicesd is allowed for soffice; it must not be enough to launch an app (a browser on a URL would be a way out)
  const o = await sb(root, lock, ['-c', '/usr/bin/open -g -j /System/Applications/Calculator.app'], { cmd: '/bin/sh' })
  assert.notEqual(o.code, 0, o.stderr)
})

test('sandbox: unix sockets only inside the job tmp', { skip: sbSkip || !mac }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const dir = fs.mkdtempSync('/tmp/dk-'), sock = path.join(dir, 's') // sun_path is ~104 bytes
  let hits = 0
  const srv = net.createServer((c) => { hits++; c.destroy() })
  await new Promise<void>((res) => srv.listen(sock, res))
  try {
    const conn = (p: string) => `import socket\ns=socket.socket(socket.AF_UNIX)\ntry: s.connect(${JSON.stringify(p)}); print("CONNECTED")\nexcept Exception as e: print("blocked", e)`
    const out = await sb(root, lock, ['-c', conn(sock)])
    assert.match(out.stdout, /blocked.*not permitted/i, out.stdout + out.stderr) // EPERM = sandbox, not a missing path
    const m = await sb(root, lock, ['-c', conn('/var/run/mDNSResponder')])
    assert.match(m.stdout, /blocked.*not permitted/i, m.stdout + m.stderr)
    const osl = `/private/tmp/OSL_PIPE_dk_${process.pid}`, srv2 = net.createServer((c) => { hits++; c.destroy() })
    await new Promise<void>((res) => srv2.listen(osl, res))
    try {
      const o = await sb(root, lock, ['-c', conn(osl)])
      assert.match(o.stdout, /blocked.*not permitted/i, o.stdout + o.stderr) // soffice may bind OSL_PIPE_*, never connect to another office's
    } finally { srv2.close() }
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(hits, 0)
    // control: the filter is a path filter, not a blanket deny soffice would trip on
    const inside = await sb(root, lock, ['-c', 'import socket,os\np=os.path.join(os.environ["TMPDIR"],"s")\na=socket.socket(socket.AF_UNIX);a.bind(p);a.listen(1)\nc=socket.socket(socket.AF_UNIX);c.connect(p);print("inside ok")'])
    assert.equal(inside.stdout.trim(), 'inside ok', inside.stderr)
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('sandbox: env does not leak', { skip: sbSkip }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  process.env.DECK_SECRET_KEY = 'leak'
  const r = await sb(root, lock, ['-c', 'import os;print(sorted(os.environ))'])
  delete process.env.DECK_SECRET_KEY
  assert.doesNotMatch(r.stdout, /DECK_SECRET_KEY|ANTHROPIC|OPENAI/)
})

test('sandbox: timeout kills the whole tree', { skip: sbSkip }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const outDir = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1')
  const r = await runSandboxed({ dataRoot: root, botId: 'b1', jobId: 'j1', runtime: lock, cmd: '/bin/sh', args: ['-c', `sleep 100 & echo $! > ${outDir}/child; wait`], timeoutMs: 500 })
  assert.equal(r.timedOut, true)
  const pid = Number(fs.readFileSync(path.join(outDir, 'child'), 'utf8'))
  assert.ok(pid > 0)
  await new Promise((res) => setTimeout(res, 100))
  assert.throws(() => process.kill(pid, 0))
})

test('sandbox: size cap', { skip: sbSkip }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const r = await sb(root, lock, ['-c', 'import os,sys\nfor i in range(5): open(os.path.join(sys.argv[1],f"f{i}"),"wb").write(b"x"*(1<<20))', path.join(root, 'bots', 'b1', 'files', 'decks', 'j1')], { maxOutputBytes: 1 << 20 })
  assert.ok(r.killedFor === 'size' || r.code !== 0, JSON.stringify(r))
})

// LibreOffice is the workload most likely to break under a tighter profile, and it needs no install, so it runs whenever present.
const SOFFICE = '/Applications/LibreOffice.app/Contents/MacOS/soffice'
test('sandbox: soffice renders under the profile', { skip: !mac || !py || !fs.existsSync(SOFFICE), timeout: 90_000 }, async (t) => {
  // A LibreOffice that can't launch at all (e.g. Gatekeeper/ASP blocks it) says nothing about the profile.
  const probe = spawnSync(SOFFICE, ['--version'], { timeout: 20_000, killSignal: 'SIGKILL', stdio: 'ignore' })
  if (probe.error || probe.status !== 0) return t.skip('LibreOffice cannot start on this machine, even outside the sandbox')
  const root = tmpRoot(), real = fs.realpathSync(SOFFICE)
  const lock = fakeRuntime(root, { path: real, root: real.replace(/(\.app)\/.*$/, '$1'), version: 'x', sha256: fileHash(real) })
  const out = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1')
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'in.txt'), 'hello deck\n')
  const r = await sb(root, lock, ['-c', 'exec "$0" --headless --norestore -env:UserInstallation=file://$TMPDIR/lo --convert-to pdf --outdir "$1" "$1/in.txt"', real, out], { cmd: '/bin/sh', timeoutMs: 60_000 })
  assert.ok(fs.existsSync(path.join(out, 'in.pdf')), JSON.stringify(r))
})

test('sandbox: a job does not outlive the process that started it', { skip: sbSkip, timeout: 60_000 }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root), pidFile = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1', 'child')
  const script = `import { runSandboxed } from ${JSON.stringify(path.resolve(import.meta.dirname, 'sandbox.ts'))}
process.on('SIGTERM', () => process.exit(0))
const [root, lock] = process.argv.slice(2)
await runSandboxed({ dataRoot: root, botId: 'b1', jobId: 'j1', runtime: JSON.parse(lock), cmd: '/bin/sh', args: ['-c', 'sleep 100 & echo $! > child; wait'], timeoutMs: 120_000 })`
  const file = path.join(root, 'host.mts') // a file, not -e: named imports from .ts only resolve through tsx for files
  fs.writeFileSync(file, script)
  const host = spawn(process.execPath, ['--import', 'tsx', file, root, JSON.stringify(lock)], { cwd: path.resolve(import.meta.dirname, '../..'), stdio: 'ignore' })
  let pid = 0
  try {
    for (let i = 0; i < 200 && !pid; i++) { await new Promise((r) => setTimeout(r, 100)); try { pid = Number(fs.readFileSync(pidFile, 'utf8').trim()) || 0 } catch { /* not yet */ } }
    assert.ok(pid, 'job never started')
    const exited = new Promise((r) => host.once('exit', r))
    host.kill('SIGTERM'); await exited
    const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
    for (let i = 0; i < 20 && alive(); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(!alive(), 'sandboxed job outlived its host')
  } finally {
    if (pid) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
    host.kill('SIGKILL')
  }
})

test('DECK_E2E: real install, python-pptx, pptxgenjs, soffice', { skip: !process.env.DECK_E2E, timeout: 900_000 }, async () => {
  const root = process.env.DECK_E2E_ROOT || tmpRoot()
  const { rt, lock } = await ensureDeckRuntime(root)
  console.log('lock', JSON.stringify(lock))
  const run = (cmd: string, args: string[], jobId = 'e2e') => runSandboxed({ dataRoot: root, botId: 'b1', jobId, runtime: lock, cmd, args, timeoutMs: 180_000 })
  const out = path.join(root, 'bots', 'b1', 'files', 'decks', 'e2e')
  const a = await run(path.join(rt, 'venv', 'bin', 'python'), ['-c', `from pptx import Presentation\np=Presentation();s=p.slides.add_slide(p.slide_layouts[5]);s.shapes.title.text="Hi py";p.save("${out}/py.pptx")`])
  assert.equal(a.code, 0, JSON.stringify(a))
  const jsFile = path.join(out, 'b.js')
  fs.writeFileSync(jsFile, `const P=require('pptxgenjs');const p=new P();p.addSlide().addText('Hi js',{x:1,y:1,w:5,h:1});p.writeFile({fileName:'${out}/js.pptx'}).then(()=>console.log('ok'))`)
  const b = await run('node', [jsFile])
  assert.equal(b.code, 0, JSON.stringify(b))
  assert.ok(fs.existsSync(path.join(out, 'py.pptx')) && fs.existsSync(path.join(out, 'js.pptx')))
  if (lock.soffice) {
    const c = await run('/bin/sh', ['-c', 'exec "$0" --headless --norestore -env:UserInstallation=file://$TMPDIR/lo --convert-to pdf --outdir "$1" "$1/py.pptx"', lock.soffice.path, out])
    assert.ok(fs.existsSync(path.join(out, 'py.pdf')), JSON.stringify(c))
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
