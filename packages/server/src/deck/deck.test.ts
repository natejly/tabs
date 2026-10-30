import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DeckIntegrityError, ensureDeckRuntime, fileHash, treeHash, verifyDeckRuntime, deckRuntimeDir, type DeckLock, type DeckDeps } from './runtime.js'
import { prepareOutDir, runSandboxed } from './sandbox.js'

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
