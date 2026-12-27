import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { IntegrityError, searchDirs, ensureRuntime, fileHash, treeHash, verifyRuntime, runtimeDir, inputsHash, type SandboxLock, type RuntimeDeps } from './runtime.js'
import { linkInstead } from '../testexchange.js'
import { prepareOutDir, runSandboxed, sanitizeOut } from './sandbox.js'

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
function fakeRuntime(dataRoot: string, soffice: SandboxLock['soffice'] = null): SandboxLock {
  const rt = runtimeDir(dataRoot)
  fs.mkdirSync(path.join(rt, 'venv', 'bin'), { recursive: true })
  fs.mkdirSync(path.join(rt, 'node', 'node_modules'), { recursive: true })
  fs.writeFileSync(path.join(rt, 'venv', 'pyvenv.cfg'), 'home = x\n')
  fs.writeFileSync(path.join(rt, 'node', 'node_modules', 'a.js'), '1')
  fs.symlinkSync('../pyvenv.cfg', path.join(rt, 'venv', 'bin', 'link'))
  const lock: SandboxLock = { version: 1, python: { base_prefix: base, treeSha256: treeHash(path.join(rt, 'venv')) }, node: { bin: fs.realpathSync(process.execPath), treeSha256: treeHash(path.join(rt, 'node')) }, soffice, inputs: inputsHash(), installedAt: 'now' }
  fs.writeFileSync(path.join(rt, 'deck.lock.json'), JSON.stringify(lock))
  return lock
}
const rtOf = (root: string) => runtimeDir(root)
const sb = (root: string, lock: SandboxLock, args: string[], extra: Partial<Parameters<typeof runSandboxed>[0]> = {}) =>
  runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'j1', runtime: lock, cmd: py, args, ...extra })

test('ids and links are refused', () => {
  const root = tmpRoot()
  assert.throws(() => prepareOutDir(root, '../x', 'decks', 'j'), /Bad Bot id/)
  assert.throws(() => prepareOutDir(root, 'b', 'decks', 'a/b'), /Bad job id/)
  assert.throws(() => prepareOutDir(root, 'b', 'decks', '..'), /Bad job id/)
  assert.throws(() => prepareOutDir(root, 'b', '../x', 'j'), /Bad output folder/)
  const { outDir } = prepareOutDir(root, 'b', 'decks', 'j')
  assert.ok(fs.statSync(outDir).isDirectory())
  const evil = tmpRoot()
  fs.rmSync(path.join(root, 'bots', 'b', 'files', 'decks'), { recursive: true })
  fs.symlinkSync(evil, path.join(root, 'bots', 'b', 'files', 'decks'))
  assert.throws(() => prepareOutDir(root, 'b', 'decks', 'j'), /link/)
  const root2 = tmpRoot()
  fs.mkdirSync(path.join(root2, 'bots', 'b'), { recursive: true })
  fs.symlinkSync(evil, path.join(root2, 'bots', 'b', 'files'))
  assert.throws(() => prepareOutDir(root2, 'b', 'decks', 'j'), /link/)
})

test('integrity: sound, tampered, missing lock, soffice mismatch', () => {
  const root = tmpRoot()
  const lock = fakeRuntime(root)
  assert.deepEqual(verifyRuntime(rtOf(root)).python, lock.python)
  fs.writeFileSync(path.join(rtOf(root), 'node', 'node_modules', 'a.js'), '2')
  assert.throws(() => verifyRuntime(rtOf(root)), IntegrityError)
  fs.writeFileSync(path.join(rtOf(root), 'node', 'node_modules', 'a.js'), '1')
  fs.writeFileSync(path.join(rtOf(root), 'venv', 'extra.py'), 'x')
  assert.throws(() => verifyRuntime(rtOf(root)), IntegrityError)
  fs.rmSync(path.join(rtOf(root), 'venv', 'extra.py'))
  fs.mkdirSync(path.join(rtOf(root), 'venv', '__pycache__')); fs.writeFileSync(path.join(rtOf(root), 'venv', '__pycache__', 'x.pyc'), 'b')
  verifyRuntime(rtOf(root)) // bytecode is ignored
  fs.rmSync(path.join(rtOf(root), 'deck.lock.json'))
  assert.throws(() => verifyRuntime(rtOf(root)), IntegrityError)
  fs.writeFileSync(path.join(rtOf(root), 'deck.lock.json'), '{not json')
  assert.throws(() => verifyRuntime(rtOf(root)), IntegrityError)

  const root2 = tmpRoot(), fake = path.join(root2, 'soffice')
  fs.writeFileSync(fake, 'bin')
  fakeRuntime(root2, { path: fake, root: root2, version: '1', sha256: fileHash(fake) })
  verifyRuntime(rtOf(root2))
  fs.writeFileSync(fake, 'evil')
  assert.throws(() => verifyRuntime(rtOf(root2)), /LibreOffice changed/)
})

function mockDeps(calls: string[][], extra: Partial<RuntimeDeps> = {}): RuntimeDeps {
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
  const [a, b] = await Promise.all([ensureRuntime(root, deps), ensureRuntime(root, deps)])
  assert.equal(a.rt, b.rt)
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1)
  assert.ok(calls.some((c) => c.includes('--require-hashes') && c.includes('--no-deps') && c.includes('--only-binary=:all:')))
  assert.ok(calls.some((c) => c[1] === 'ci' && c.includes('--ignore-scripts')))
  assert.equal(a.lock.soffice, null)
  assert.ok(fs.existsSync(path.join(a.rt, 'node', 'package-lock.json')))
  assert.deepEqual(fs.readdirSync(path.dirname(a.rt)), ['deck'], 'staging dir renamed away')
  await ensureRuntime(root, deps)
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1, 'later calls only verify')
})
test('installer: failure leaves no runtime dir; soffice recorded when present', async () => {
  const root = tmpRoot()
  const bad = mockDeps([], { exec: async (_c, a) => { if (a[0] === 'ci') throw new Error('network down'); return { stdout: '' } }, which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) })
  await assert.rejects(ensureRuntime(root, bad), /network down/)
  assert.deepEqual(fs.readdirSync(path.join(root, 'runtimes')), [])
  const fake = path.join(root, 'soffice'); fs.writeFileSync(fake, 'bin')
  const { lock } = await ensureRuntime(root, mockDeps([], { findSoffice: () => fake, which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) }))
  assert.equal(lock.soffice?.sha256, fileHash(fake))
})

const oldLock = (root: string) => { // an install made before `inputs` existed: same files, no hash
  const lock = fakeRuntime(root), f = path.join(rtOf(root), 'deck.lock.json')
  delete (lock as { inputs?: string }).inputs
  fs.writeFileSync(f, JSON.stringify(lock))
}
test('upgrade: an install from older lock files is rebuilt in place on the next run', async () => {
  const root = tmpRoot(), calls: string[][] = []
  oldLock(root)
  assert.equal(fs.readFileSync(path.join(rtOf(root), 'venv', 'pyvenv.cfg'), 'utf8'), 'home = x\n')
  const { lock } = await ensureRuntime(root, mockDeps(calls, { which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) }))
  assert.equal(lock.inputs, inputsHash())
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1)
  assert.equal(fs.readFileSync(path.join(rtOf(root), 'venv', 'pyvenv.cfg'), 'utf8'), 'v', 'the new venv replaced the old one')
  assert.deepEqual(fs.readdirSync(path.dirname(rtOf(root))), ['deck'], 'staging dir renamed away')
  await ensureRuntime(root, mockDeps(calls))
  assert.equal(calls.filter((c) => c[1] === '-m').length, 1, 'current lock: only verified')
})
test('upgrade: when it fails the old toolchain keeps working, and is not retried until a restart', async () => {
  const root = tmpRoot(); oldLock(root)
  let tries = 0
  const bad = mockDeps([], { exec: async (_c, a) => { if (a[0] === 'install') { tries++; throw new Error('offline') } return { stdout: '' } }, which: (n) => (n === 'node' ? process.execPath : `/fake/${n}`) })
  const { lock } = await ensureRuntime(root, bad)
  assert.equal(lock.inputs, undefined, 'still the old install')
  assert.equal(fs.readFileSync(path.join(rtOf(root), 'venv', 'pyvenv.cfg'), 'utf8'), 'home = x\n')
  await ensureRuntime(root, bad)
  assert.equal(tries, 1)
  assert.deepEqual(fs.readdirSync(path.dirname(rtOf(root))), ['deck'], 'no staging left behind')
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
  const c = await runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'j2', runtime: lock, cmd: '/usr/bin/curl', args: ['-sS', '--max-time', '5', 'https://example.com'], host: { exec: ['/usr/bin/curl'] } })
  assert.notEqual(c.code, 0)
})

test('sandbox: no DNS, no HTTPS', { skip: sbSkip || !mac }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const g = await sb(root, lock, ['-c', 'import socket;socket.getaddrinfo("example.com", 443)'])
  assert.notEqual(g.code, 0, 'getaddrinfo must fail (mDNSResponder/XPC closed)')
  const u = await sb(root, lock, ['-c', 'import urllib.request;urllib.request.urlopen("https://example.com", timeout=5)'])
  assert.notEqual(u.code, 0)
  const n = await runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'j2', runtime: lock, cmd: fs.realpathSync(process.execPath), args: ['-e', 'require("dns").lookup("example.com",(e)=>process.exit(e?7:0))'] })
  assert.equal(n.code, 7, n.stderr)
  // launchservicesd is allowed for soffice; it must not be enough to launch an app (a browser on a URL would be a way out)
  const o = await sb(root, lock, ['-c', '/usr/bin/open -g -j /System/Applications/Calculator.app'], { cmd: '/bin/sh', host: { exec: ['/bin/sh', '/bin/bash', '/usr/bin/open'] } })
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
  const r = await runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'j1', runtime: lock, cmd: '/bin/sh', args: ['-c', `sleep 100 & echo $! > ${outDir}/child; wait`], timeoutMs: 500, host: { exec: ['/bin/sh', '/bin/bash', '/bin/sleep'] } })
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
  const r = await sb(root, lock, ['-c', 'import os,subprocess,sys\nsubprocess.run([sys.argv[1], "--headless", "--norestore", "-env:UserInstallation=file://" + os.environ["TMPDIR"] + "/lo", "--convert-to", "pdf", "--outdir", sys.argv[2], sys.argv[2] + "/in.txt"], check=True)', real, out], { timeoutMs: 60_000, host: { exec: [lock.soffice!.root] } })
  assert.ok(fs.existsSync(path.join(out, 'in.pdf')), JSON.stringify(r))
})

test('sandbox: a job does not outlive the process that started it', { skip: sbSkip, timeout: 60_000 }, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root), pidFile = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1', 'child')
  const script = `import { runSandboxed } from ${JSON.stringify(path.resolve(import.meta.dirname, 'sandbox.ts'))}
process.on('SIGTERM', () => process.exit(0))
const [root, lock] = process.argv.slice(2)
await runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'j1', runtime: JSON.parse(lock), cmd: '/bin/sh', args: ['-c', 'sleep 100 & echo $! > child; wait'], timeoutMs: 120_000, host: { exec: ['/bin/sh', '/bin/bash', '/bin/sleep'] } })`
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
  const { rt, lock } = await ensureRuntime(root)
  console.log('lock', JSON.stringify(lock))
  const run = (cmd: string, args: string[], jobId = 'e2e') => runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId, runtime: lock, cmd, args, timeoutMs: 180_000 })
  const out = path.join(root, 'bots', 'b1', 'files', 'decks', 'e2e')
  const a = await run(path.join(rt, 'venv', 'bin', 'python'), ['-c', `from pptx import Presentation\np=Presentation();s=p.slides.add_slide(p.slide_layouts[5]);s.shapes.title.text="Hi py";p.save("${out}/py.pptx")`])
  assert.equal(a.code, 0, JSON.stringify(a))
  const jsFile = path.join(out, 'b.js')
  fs.writeFileSync(jsFile, `const P=require('pptxgenjs');const p=new P();p.addSlide().addText('Hi js',{x:1,y:1,w:5,h:1});p.writeFile({fileName:'${out}/js.pptx'}).then(()=>console.log('ok'))`)
  const b = await run('node', [jsFile])
  assert.equal(b.code, 0, JSON.stringify(b))
  assert.ok(fs.existsSync(path.join(out, 'py.pptx')) && fs.existsSync(path.join(out, 'js.pptx')))
  if (lock.soffice) {
    const c = await runSandboxed({ dataRoot: root, botId: 'b1', outParent: 'decks', jobId: 'e2e', runtime: lock, cmd: path.join(rt, 'venv', 'bin', 'python'), timeoutMs: 180_000, host: { exec: [lock.soffice.root] },
      args: ['-c', 'import os,subprocess,sys\nsubprocess.run([sys.argv[1], "--headless", "--norestore", "-env:UserInstallation=file://" + os.environ["TMPDIR"] + "/lo", "--convert-to", "pdf", "--outdir", sys.argv[2], sys.argv[2] + "/py.pptx"], check=True)', lock.soffice.path, out] })
    assert.ok(fs.existsSync(path.join(out, 'py.pdf')), JSON.stringify(c))
  }
})


// ---- red team 2026-11-11: a script job must not exec host tools, see other processes, outlive its run, fill tmp or share memory ----
const macOnly = { skip: sbSkip || !mac }
const run = async (root: string, lock: SandboxLock, code: string, extra: Partial<Parameters<typeof runSandboxed>[0]> = {}) => sb(root, lock, ['-c', code], extra)
const results = (r: { stdout: string; stderr: string }) => { try { return JSON.parse(r.stdout) as Record<string, string> } catch { throw new Error(`no JSON: ${r.stdout} ${r.stderr}`) } }
const PRELUDE = `import os, sys, json, subprocess, ctypes, ctypes.util
res = {}
def attempt(k, f):
    try: res[k] = 'ALLOWED ' + str(f())[:60]
    except BaseException as e: res[k] = type(e).__name__
`

test('red team F1/F2: a script cannot exec /usr/bin, /bin or /usr/sbin tools, nor reuse a shell', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const r = results(await run(root, lock, PRELUDE + `
for k, argv in {'leaks': ['/usr/bin/leaks', '-h'], 'sh': ['/bin/sh', '-c', 'echo hi'], 'bash': ['/bin/bash', '-c', 'echo hi'], 'arp': ['/usr/sbin/arp', '-a'], 'netstat': ['/usr/sbin/netstat', '-rn'],
                'system_profiler': ['/usr/sbin/system_profiler', 'SPHardwareDataType'], 'ioreg': ['/usr/sbin/ioreg', '-l'], 'sysctl': ['/usr/sbin/sysctl', '-a'], 'uname': ['/usr/bin/uname', '-a'], 'ps': ['/bin/ps', 'aux'], 'osascript': ['/usr/bin/osascript', '-e', '1']}.items():
    attempt(k, lambda argv=argv: subprocess.run(argv, capture_output=True).returncode)
attempt('execv sh', lambda: os.execv('/bin/sh', ['sh', '-c', 'echo exec']))
print(json.dumps(res))`))
  for (const [k, v] of Object.entries(r)) assert.equal(v, 'PermissionError', `${k}: ${v}`)
})

test('red team F1/F2: other processes are invisible: no listing, no args, no task port, no signals', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  const r = results(await run(root, lock, PRELUDE + `
libc = ctypes.CDLL(ctypes.util.find_library('c'), use_errno=True)
def sysctl(mib, n):
    arr = (ctypes.c_int * 4)(*mib); size = ctypes.c_size_t(0)
    if libc.sysctl(arr, n, None, ctypes.byref(size), None, 0) != 0: raise OSError(ctypes.get_errno(), 'sysctl')
    return size.value
attempt('kern.proc.all', lambda: sysctl([1, 14, 0], 3))
attempt('procargs2 of parent', lambda: sysctl([1, 49, os.getppid()], 3))
attempt('hw.ncpu still works', lambda: os.cpu_count())
mach = ctypes.CDLL(ctypes.util.find_library('System')); port = ctypes.c_uint32(0)
attempt('task_for_pid parent', lambda: 'ok' if mach.task_for_pid(mach.mach_task_self(), os.getppid(), ctypes.byref(port)) == 0 else (_ for _ in ()).throw(PermissionError()))
attempt('proc_listpids', lambda: libc.proc_listpids(1, 0, (ctypes.c_int * 1024)(), 4096) or (_ for _ in ()).throw(PermissionError()))
attempt('proc_pidinfo parent', lambda: libc.proc_pidinfo(os.getppid(), 3, 0, (ctypes.c_char * 512)(), 512) or (_ for _ in ()).throw(PermissionError()))
attempt('kill parent', lambda: os.kill(os.getppid(), 0))
print(json.dumps(res))`))
  assert.match(r['hw.ncpu still works']!, /^ALLOWED/)
  for (const k of ['kern.proc.all', 'procargs2 of parent', 'task_for_pid parent', 'proc_listpids', 'proc_pidinfo parent', 'kill parent']) assert.ok(!r[k]!.startsWith('ALLOWED'), `${k}: ${r[k]}`)
})

test('red team F3/F8: a script cannot fork, so a setsid daemon cannot outlive the run or write after it', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root), outDir = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1')
  const code = PRELUDE + `
def daemon():
    if os.fork() > 0: return 'parent'
    os.setsid()
    if os.fork() > 0: os._exit(0)
    import time
    for fd in (0, 1, 2): os.dup2(os.open(os.devnull, os.O_RDWR), fd)
    for i in range(100):
        open('heartbeat', 'w').write(str(i)); time.sleep(0.2)
    os._exit(0)
attempt('fork daemon', daemon)
attempt('posix_spawn', lambda: os.posix_spawn('/bin/echo', ['echo'], os.environ))
attempt('multiprocessing', lambda: __import__('multiprocessing').Process(target=print).start())
print(json.dumps(res))`
  const r = results(await run(root, lock, code))
  for (const [k, v] of Object.entries(r)) assert.ok(!v.startsWith('ALLOWED') && !/parent/.test(v), `${k}: ${v}`)
  await new Promise((res) => setTimeout(res, 1500))
  assert.ok(!fs.existsSync(path.join(outDir, 'heartbeat')), 'nothing wrote after the run')
})

test('red team F3/F8: a host job that daemonises is swept: nothing survives the run and no file is written after it', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root), outDir = path.join(root, 'bots', 'b1', 'files', 'decks', 'j1')
  const code = `import os, time
if os.fork() == 0:
    os.setsid()
    if os.fork() == 0:
        open('pid', 'w').write(str(os.getpid()))
        for fd in (0, 1, 2): os.dup2(os.open(os.devnull, os.O_RDWR), fd)
        for i in range(200):
            open('heartbeat', 'w').write(str(i)); time.sleep(0.2)
    os._exit(0)
time.sleep(1)`
  const r = await run(root, lock, code, { host: { exec: [] } })
  assert.equal(r.code, 0, r.stderr)
  const pid = Number(fs.readFileSync(path.join(outDir, 'pid'), 'utf8'))
  assert.ok(pid > 0)
  await new Promise((res) => setTimeout(res, 300))
  assert.throws(() => process.kill(pid, 0), 'the daemon was killed by the sweep')
  const beat = fs.readFileSync(path.join(outDir, 'heartbeat'), 'utf8')
  await new Promise((res) => setTimeout(res, 1000))
  assert.equal(fs.readFileSync(path.join(outDir, 'heartbeat'), 'utf8'), beat, 'no write after the run returned')
})

test('red team F4: tmp counts against the cap, kills the run and leaves nothing; OSL_PIPE is closed to script jobs', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  // a private TMPDIR: other test files run sandbox jobs concurrently, so the shared tmpdir listing is not ours alone
  const outer = process.env.TMPDIR, mine0 = fs.mkdtempSync(path.join(os.tmpdir(), 'f4-tmp-'))
  process.env.TMPDIR = mine0
  try {
    const r = await run(root, lock, "import os\nfor i in range(60): open(os.path.join(os.environ['TMPDIR'], f'f{i}'), 'wb').write(b'x' * (1 << 20))\nprint('wrote 60 MB to tmp')", { maxOutputBytes: 8 << 20, maxFileBytes: 4 << 20 })
    assert.ok(r.killedFor === 'size' || r.code !== 0, JSON.stringify(r))
    assert.deepEqual(fs.readdirSync(mine0), [], 'the job tmp is gone')
  } finally { if (outer === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = outer; fs.rmSync(mine0, { recursive: true, force: true }) }
  const pipe = `/private/tmp/OSL_PIPE_redteam_${process.pid}`
  const w = results(await run(root, lock, PRELUDE + `
attempt('mkdir', lambda: os.mkdir(${JSON.stringify(pipe)}))
attempt('file', lambda: open(${JSON.stringify(pipe + '_f')}, 'w').write('x'))
print(json.dumps(res))`))
  assert.deepEqual(w, { mkdir: 'PermissionError', file: 'PermissionError' })
  assert.ok(!fs.existsSync(pipe) && !fs.existsSync(pipe + '_f'))
  // a host job (LibreOffice) may make its pipe, and only what it made is removed afterwards
  const mine = `/private/tmp/OSL_PIPE_keep_${process.pid}`; fs.writeFileSync(mine, 'not this job')
  try {
    await run(root, lock, `import os\nos.mkdir(${JSON.stringify(pipe)})\nopen(${JSON.stringify(pipe)} + '/sock', 'w').write('x' * 1000)`, { host: { exec: [] } })
    assert.ok(!fs.existsSync(pipe), 'the job\'s residue is removed')
    assert.ok(fs.existsSync(mine), 'something else\'s is not')
  } finally { fs.rmSync(mine, { force: true }); fs.rmSync(pipe, { recursive: true, force: true }) }
})

test('red team F5: no POSIX or SysV shared memory or semaphores', macOnly, async () => {
  const root = tmpRoot(), lock = fakeRuntime(root)
  // A new SysV key each run: an object outlives its process, so a fixed key would test making one only on the first run after a boot.
  const key = randomInt(1, 2 ** 31 - 1)
  const r = results(await run(root, lock, PRELUDE + `
from multiprocessing import shared_memory
libc = ctypes.CDLL(ctypes.util.find_library('c'), use_errno=True)
def sysv(fn, *a):
    got = fn(*a)
    if got == -1: raise OSError(ctypes.get_errno(), 'sysv')
    return got
attempt('posix shm', lambda: shared_memory.SharedMemory(name='rtxbot_${process.pid}', create=True, size=100))
attempt('posix sem', lambda: __import__('multiprocessing').Semaphore(1))
attempt('sysv shmget', lambda: sysv(libc.shmget, ${key}, 100, 0o666 | 0o1000))
attempt('sysv semget', lambda: sysv(libc.semget, ${key}, 1, 0o666 | 0o1000))
attempt('sysv msgget', lambda: sysv(libc.msgget, ${key}, 0o666 | 0o1000))
print(json.dumps(res))`))
  for (const [k, v] of Object.entries(r)) assert.ok(!v.startsWith('ALLOWED'), `${k}: ${v}`)
  for (const k of ['sysv shmget', 'sysv semget', 'sysv msgget']) assert.equal(r[k], 'PermissionError', `${k}: ${r[k]}`) // refused, not out of slots
})

test('toolchain lookup includes the install dirs a Finder-launched app lacks from PATH', () => {
  const old = process.env.PATH, oldB = process.env.BOATHOUSE_BIN_DIRS
  process.env.PATH = '/usr/bin:/bin'; process.env.BOATHOUSE_BIN_DIRS = '/opt/homebrew/bin'
  try { const d = searchDirs(); assert.ok(d.includes('/usr/bin') && d.includes('/opt/homebrew/bin')) } finally { process.env.PATH = old; if (oldB === undefined) delete process.env.BOATHOUSE_BIN_DIRS; else process.env.BOATHOUSE_BIN_DIRS = oldB }
})

test('cleaning a job folder stays in it when it, or a folder in it, is replaced meanwhile', { skip: process.platform !== 'linux' }, (t) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'clean-')), at = (n: string) => path.join(root, n)
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(at('other')); fs.writeFileSync(at('other/a.txt'), 'x'); fs.linkSync(at('other/a.txt'), at('other/b.txt')); fs.symlinkSync('a.txt', at('other/link'))
  const job = () => { fs.rmSync(at('job'), { recursive: true, force: true }); fs.mkdirSync(at('job/sub'), { recursive: true }); fs.writeFileSync(at('job/sub/keep.txt'), 'x'); fs.symlinkSync('/etc', at('job/sub/evil')); fs.symlinkSync('/', at('job/root')) }
  job()
  assert.deepEqual(sanitizeOut(at('job')).sort(), ['root', 'sub/evil']); assert.deepEqual(fs.readdirSync(at('job/sub')), ['keep.txt'])
  job()
  const own = fs.lstatSync, m = t.mock.method(fs, 'lstatSync', (p: string) => { const r = own(p); if (p.endsWith('/sub')) { m.mock.restore(); linkInstead(at('job/sub'), at('other')) } return r })
  assert.throws(() => sanitizeOut(at('job')))
  fs.rmSync(at('job'), { recursive: true }); fs.symlinkSync(at('other'), at('job'))
  assert.throws(() => sanitizeOut(at('job')))
  assert.deepEqual(fs.readdirSync(at('other')).sort(), ['a.txt', 'b.txt', 'link'])
})
