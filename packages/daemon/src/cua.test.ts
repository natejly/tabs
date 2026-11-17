import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCua, type CuaDeps, type ExecResult } from './cua.js'

const NAME = 'Boathouse Computer Use.app'
const EXE = 'boathouse-computeruse'
const PID = 4242
const TEAM = 'ABCDE12345'
const DEV_ID_DR = 'designated => identifier "com.natejly.boathouse" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = ' + `"${TEAM}"`
const SELF_DR = 'designated => identifier "com.natejly.boathouse" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"'
const ADHOC_DR = 'designated => cdhash H"aabbccddeeff00112233445566778899aabbccdd"'

function makeApp(dir: string, version: string, body = 'x'): string {
  const app = join(dir, NAME)
  rmSync(app, { recursive: true, force: true })
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
  writeFileSync(join(app, 'Contents/MacOS', EXE), body)
  writeFileSync(join(app, 'Contents/Info.plist'), `<plist><dict><key>CFBundleVersion</key>\n<string>${version}</string></dict></plist>`)
  return app
}

/** A fake Mac: a Node unix-socket server for the helper, and an exec that fakes codesign/ditto/open/ps. Nothing real is touched. */
function rig(o: { hostDr?: string; sourceVersion?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cua-'))
  const srcDir = join(root, 'src'); mkdirSync(srcDir)
  const sockDir = join(root, 's'); mkdirSync(sockDir, { mode: 0o700 }); chmodSync(sockDir, 0o700)
  const sock = join(sockDir, 'cua.sock')
  const home = join(root, 'home')
  makeApp(srcDir, o.sourceVersion ?? '1')
  const st = {
    calls: [] as string[], runs: [] as string[][], prompts: [] as string[], opens: 0, dittos: 0, closed: 0,
    pidBad: false, openOk: true, badVerify: new Set<string>(), badRequirement: false, healOnDitto: false,
    runReply: { ok: true, exitCode: 0, stdout: '{"ok":true}' } as Record<string, unknown> | 'hang' | 'drop',
    ping: { accessibility: true, screen: true, locked: false },
    server: undefined as net.Server | undefined, alive: new Set<number>(), clock: 1000, quitSeen: 0,
  }
  const conns = new Set<net.Socket>()
  const startHelper = async () => {
    rmSync(sock, { force: true })
    const server = net.createServer((c) => {
      conns.add(c)
      let buf = ''
      c.on('data', (d) => {
        buf += d
        if (!buf.includes('\n')) return
        const req = JSON.parse(buf.split('\n')[0]!)
        const send = (x: unknown) => c.end(`${JSON.stringify(x)}\n`)
        if (req.op === 'ping') return send({ ok: true, pid: PID, version: '1', ...st.ping })
        if (req.op === 'prompt') { st.prompts.push(req.perm); return send({ ok: true, granted: false }) }
        if (req.op === 'quit') { st.quitSeen++; send({ ok: true }); st.alive.delete(PID); server.close(); for (const x of conns) x.destroy(); return }
        if (req.op === 'run') {
          st.runs.push(req.argv)
          if (st.runReply === 'drop') return c.destroy()
          if (st.runReply === 'hang') return
          return send(st.runReply)
        }
        send({ ok: false, why: 'unknown' })
      })
      c.on('close', () => { conns.delete(c); st.closed++ })
    })
    await new Promise<void>((r) => server.listen(sock, r))
    st.server = server
    st.alive.add(PID)
  }
  const die = () => { st.alive.delete(PID); st.server?.close(); for (const x of conns) x.destroy(); rmSync(sock, { force: true }) }
  const installed = () => join(home, NAME)
  const exec = async (file: string, args: string[]): Promise<ExecResult> => {
    st.calls.push(`${file.split('/').pop()} ${args.join(' ')}`)
    const ok = (stdout = '', stderr = ''): ExecResult => ({ code: 0, stdout, stderr })
    if (file.endsWith('codesign')) {
      if (args[0] === '-d') return ok('', `Executable=/x\n${o.hostDr ?? ''}`)
      if (/^\d+$/.test(args.at(-1)!)) return st.pidBad ? { code: 1, stdout: '', stderr: 'does not satisfy' } : ok() // a live pid
      if (args[0] === '-dvvv') return ok('', `CDHash=${createHash('sha1').update(readFileSync(args[1]!)).digest('hex')}`)
      const path = args.at(-1)!
      if (st.badVerify.has(path) || [...st.badVerify].some((p) => path.startsWith(p + '/'))) return { code: 1, stdout: '', stderr: 'invalid signature' }
      if (args.some((a) => a.startsWith('-R=')) && st.badRequirement) return { code: 3, stdout: '', stderr: 'requirement failed' }
      return ok()
    }
    if (file.endsWith('ditto')) { st.dittos++; if (st.healOnDitto) st.badVerify.delete(installed()); cpSync(args.at(-2)!, args.at(-1)!, { recursive: true }); return ok() }
    if (file.endsWith('open')) { st.opens++; if (!st.openOk) return { code: 1, stdout: '', stderr: 'launch denied' }; if (!st.alive.has(PID)) await startHelper(); return ok() } // LaunchServices does not start a second copy
    throw new Error(`unexpected exec ${file}`)
  }
  const deps: Partial<CuaDeps> = {
    exec, home: () => home, sockPath: () => sock, sourceApp: () => join(srcDir, NAME), uid: process.getuid?.(),
    hostApp: () => (o.hostDr ? '/Applications/Boathouse.app' : undefined),
    now: () => st.clock, sleep: async (ms) => { st.clock += ms; await new Promise((r) => setImmediate(r)) },
    alive: (p) => st.alive.has(p), kill: (p) => { st.alive.delete(p) },
  }
  const cleanup = () => { die(); rmSync(root, { recursive: true, force: true }) }
  return { st, deps, srcDir, home, installed, cua: () => createCua(deps), die, cleanup }
}
const live = () => new AbortController().signal

test('fresh install: verified, copied by ditto, launched through open with the socket arg, then the run goes through', async () => {
  const r = rig()
  try {
    const res = await r.cua().request(['status'], live())
    assert.deepEqual(res, { ok: true, exitCode: 0, stdout: '{"ok":true}' })
    assert.ok(existsSync(join(r.installed(), 'Contents/MacOS', EXE)))
    assert.deepEqual(r.st.runs, [['status']])
    assert.equal(r.st.dittos, 1)
    const open = r.st.calls.find((c) => c.startsWith('open '))!
    assert.equal(open, `open -g -j -a ${r.installed()} --args --socket ${join(r.deps.sockPath!(), '')}`)
    assert.ok(r.st.calls.some((c) => c === `codesign --verify --strict --deep ${join(r.srcDir, NAME)}`), 'source verified')
    assert.deepEqual(readdirSync(r.home), [NAME], 'no staging leftovers')
  } finally { r.cleanup() }
})

test('a newer source replaces the installed copy: the running helper is asked to quit, then the new one launches', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    makeApp(r.srcDir, '2', 'new binary')
    const second = r.cua() // a new daemon run
    await second.request(['status'], live())
    assert.equal(r.st.quitSeen, 1)
    assert.equal(r.st.dittos, 2)
    assert.equal(r.st.opens, 2)
    assert.match(readFileSync(join(r.installed(), 'Contents/Info.plist'), 'utf8'), /<string>2<\/string>/)
    assert.deepEqual(readdirSync(r.home), [NAME])
  } finally { r.cleanup() }
})

test('same version and same code: nothing is copied', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    await r.cua().request(['status'], live())
    assert.equal(r.st.dittos, 1)
    assert.equal(r.st.quitSeen, 0)
  } finally { r.cleanup() }
})

test('same CFBundleVersion but different code still updates (cdhash)', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    makeApp(r.srcDir, '1', 'patched')
    await r.cua().request(['status'], live())
    assert.equal(r.st.dittos, 2)
  } finally { r.cleanup() }
})

test('when Boathouse is Developer ID signed, a source that fails the derived requirement is refused and nothing is installed or launched', async () => {
  const r = rig({ hostDr: DEV_ID_DR })
  try {
    r.st.badRequirement = true
    const res = await r.cua().request(['status'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /same signer/)
    assert.equal(r.st.opens, 0)
    assert.ok(!existsSync(r.installed()))
    const req = r.st.calls.find((c) => c.includes('-R='))!
    assert.ok(req.includes(`-R=identifier "com.natejly.boathouse.computeruse" and anchor apple generic`) && req.includes(`certificate leaf[subject.OU] = "${TEAM}"`) && !req.includes('"com.natejly.boathouse"'), req)
  } finally { r.cleanup() }
})

test('an unsigned source is refused too (no team: strict verify only)', async () => {
  const r = rig()
  try {
    r.st.badVerify.add(join(r.srcDir, NAME))
    const res = await r.cua().request(['status'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /not validly signed/)
    assert.equal(r.st.opens, 0)
  } finally { r.cleanup() }
})

test('a tampered installed copy is refused before launch', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    r.die()
    r.st.badVerify.add(r.installed())
    const res = await r.cua().request(['status'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /installed Boathouse Computer Use is not validly signed/)
    assert.equal(r.st.opens, 1)
  } finally { r.cleanup() }
})

test('identity mismatch: a process that is not the installed executable gets no run', async () => {
  const r = rig()
  try {
    r.st.pidBad = true // a process that only claims the installed path
    const res = await r.cua().request(['click', '@s1:e1'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /Refusing/)
    assert.deepEqual(r.st.runs, [])
  } finally { r.cleanup() }
})

test('a socket folder that is not private is refused', async () => {
  const r = rig()
  try {
    chmodSync(join(r.deps.sockPath!(), '..'), 0o755)
    const res = await r.cua().request(['status'], live())
    assert.match((res as { message: string }).message, /private folder/)
    assert.deepEqual(r.st.runs, [])
  } finally { r.cleanup() }
})

test('respawn: a helper that died is relaunched by the next request; a death mid-request fails only that request', async () => {
  const r = rig()
  try {
    const cua = r.cua()
    await cua.request(['status'], live())
    r.die()
    assert.equal((await cua.request(['status'], live())).ok, true)
    assert.equal(r.st.opens, 2)
    r.st.runReply = 'drop'
    assert.deepEqual(await cua.request(['status'], live()), { ok: false, message: 'Computer Use helper stopped' })
    r.die()
    r.st.runReply = { ok: true, exitCode: 0, stdout: 'back' }
    assert.deepEqual(await cua.request(['status'], live()), { ok: true, exitCode: 0, stdout: 'back' })
    assert.equal(r.st.opens, 3)
  } finally { r.cleanup() }
})

test('cancel closes the socket so the helper kills its child', async () => {
  const r = rig()
  try {
    const cua = r.cua()
    await cua.request(['status'], live()) // installs and launches
    r.st.runReply = 'hang'
    const ctl = new AbortController()
    const closedBefore = r.st.closed
    const p = cua.request(['snapshot', '--compact'], ctl.signal)
    for (let i = 0; i < 100 && r.st.runs.length < 2; i++) await new Promise((x) => setTimeout(x, 10))
    ctl.abort()
    assert.deepEqual(await p, { ok: false, message: 'Cancelled' })
    for (let i = 0; i < 100 && r.st.closed === closedBefore + 3; i++) await new Promise((x) => setTimeout(x, 10))
    assert.ok(r.st.closed > closedBefore, 'the helper saw the connection close')
  } finally { r.cleanup() }
})

test('launch failures back off 2s, 4s, ... and a later success resets', async () => {
  const r = rig()
  try {
    r.st.openOk = false
    const cua = r.cua()
    const msg = async () => (await cua.request(['status'], live()) as { message: string }).message
    assert.match(await msg(), /Could not launch/)
    assert.equal(r.st.opens, 1)
    assert.match(await msg(), /retrying in 2s/)
    assert.equal(r.st.opens, 1, 'no launch inside the window')
    r.st.clock += 2000
    assert.match(await msg(), /Could not launch/)
    assert.equal(r.st.opens, 2)
    r.st.clock += 3000
    assert.match(await msg(), /retrying in 1s/)
    r.st.clock += 1000
    r.st.openOk = true
    assert.equal((await cua.request(['status'], live())).ok, true)
    assert.equal(r.st.opens, 3)
  } finally { r.cleanup() }
})

test('why codes map to clear messages; accessibility prompts once per daemon run', async () => {
  const r = rig()
  try {
    const cua = r.cua()
    r.st.runReply = { ok: false, why: 'locked' }
    assert.deepEqual(await cua.request(['click', '@s1:e1'], live()), { ok: false, message: 'The Mac is locked, so Boathouse Computer Use will not act.' })
    r.st.runReply = { ok: false, why: 'accessibility' }
    const want = { ok: false, message: 'Boathouse Computer Use needs Accessibility: System Settings > Privacy & Security > Accessibility.' }
    assert.deepEqual(await cua.request(['click', '@s1:e1'], live()), want)
    assert.deepEqual(await cua.request(['click', '@s1:e1'], live()), want)
    assert.deepEqual(r.st.prompts, ['accessibility'])
    r.st.runReply = { ok: true, exitCode: 1, stdout: '{"ok":false,"error":{"code":"PERM_DENIED"}}' }
    await cua.request(['screenshot', '--app', 'Mail'], live())
    await cua.request(['screenshot', '--app', 'Mail'], live())
    assert.deepEqual(r.st.prompts, ['accessibility', 'screen'])
    assert.equal(cua.info()?.mode, 'helper')
  } finally { r.cleanup() }
})

test('an installed copy that fails verify is reinstalled from the verified source, then launched', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    r.die()
    r.st.badVerify.add(r.installed()); r.st.healOnDitto = true // a nested resource was modified; a fresh copy is intact
    const res = await r.cua().request(['status'], live())
    assert.equal(res.ok, true)
    assert.equal(r.st.dittos, 2)
    assert.equal(r.st.opens, 2)
    assert.deepEqual(readdirSync(r.home), [NAME])
  } finally { r.cleanup() }
})

test('a broken installed copy and a broken source: refused, nothing launched', async () => {
  const r = rig()
  try {
    await r.cua().request(['status'], live())
    r.die()
    r.st.badVerify.add(r.installed()); r.st.badVerify.add(join(r.srcDir, NAME))
    const res = await r.cua().request(['status'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /bundled Boathouse Computer Use is not validly signed/)
    assert.equal(r.st.dittos, 1)
    assert.equal(r.st.opens, 1)
  } finally { r.cleanup() }
})

test('requirement is derived from the host DR for both shapes; ad-hoc and unsigned hosts pin nothing', async () => {
  const { helperRequirement } = await import('./cua.js')
  assert.equal(helperRequirement(SELF_DR), 'identifier "com.natejly.boathouse.computeruse" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"')
  assert.ok(helperRequirement(DEV_ID_DR)!.startsWith('identifier "com.natejly.boathouse.computeruse" and anchor apple generic'))
  assert.equal(helperRequirement(ADHOC_DR), undefined)
  assert.equal(helperRequirement(undefined), undefined)
  assert.equal(helperRequirement('code object is not signed at all'), undefined)
  assert.equal(helperRequirement('designated => anchor apple generic'), 'identifier "com.natejly.boathouse.computeruse" and (anchor apple generic)') // no identifier clause: add one
  for (const [name, dr] of [['self-signed', SELF_DR], ['ad-hoc', ADHOC_DR]] as const) {
    const r = rig({ hostDr: dr })
    try {
      await r.cua().request(['status'], live())
      const withR = r.st.calls.filter((c) => c.includes('-R=') && !/ \d+$/.test(c))
      assert.equal(withR.length > 0, name === 'self-signed', name)
      if (name === 'self-signed') assert.ok(withR.every((c) => c.includes('certificate leaf = H"0123')), name)
    } finally { r.cleanup() }
  }
})

test('the running helper is verified by codesign on its pid (requirement, else cdhash) after launch; the update path verifies before it quits anything', async () => {
  const r = rig({ hostDr: SELF_DR })
  const a = rig()
  try {
    await r.cua().request(['status'], live())
    assert.ok(r.st.calls.some((c) => c === `codesign --verify -R=identifier "com.natejly.boathouse.computeruse" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567" ${PID}`))
    await a.cua().request(['status'], live())
    assert.ok(a.st.calls.some((c) => new RegExp(`^codesign --verify -R=cdhash H"[0-9a-f]+" ${PID}$`).test(c)), 'ad-hoc host: pinned to the installed cdhash')
    // update with a running helper that fails the check: nothing is quit or killed
    makeApp(a.srcDir, '2', 'new')
    a.st.pidBad = true
    const res = await a.cua().request(['status'], live())
    assert.equal(res.ok, false)
    assert.match((res as { message: string }).message, /Refusing/)
    assert.equal(a.st.quitSeen, 0)
    assert.ok(a.st.alive.has(PID), 'never killed')
    assert.equal(a.st.dittos, 1)
  } finally { r.cleanup(); a.cleanup() }
})

test('packaged: BOATHOUSE_CUA_APP and BOATHOUSE_CUA_HOME are ignored', async () => {
  const { sourceApp, cuaHome } = await import('./cua.js')
  const dir = mkdtempSync(join(tmpdir(), 'cua-env-'))
  try {
    makeApp(dir, '1')
    assert.equal(sourceApp({ BOATHOUSE_CUA_APP: join(dir, NAME) }), join(dir, NAME))
    assert.equal(sourceApp({ BOATHOUSE_CUA_APP: join(dir, NAME), BOATHOUSE_RESOURCES: '/nonexistent' }), undefined)
    assert.equal(cuaHome({ BOATHOUSE_CUA_HOME: '/x' }), '/x')
    assert.match(cuaHome({ BOATHOUSE_CUA_HOME: '/x', BOATHOUSE_RESOURCES: '/r' }), /Library\/Application Support\/Boathouse\/ComputerUse$/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('unsigned and tampered why codes; tampered forces a reinstall on the next request; ditto drops quarantine', async () => {
  const r = rig()
  try {
    const cua = r.cua()
    r.st.runReply = { ok: false, why: 'unsigned' }
    assert.deepEqual(await cua.request(['click', '@s1:e1'], live()), { ok: false, message: 'Boathouse Computer Use only runs from a signed Boathouse build (see docs/shipping.md).' })
    assert.equal(r.st.dittos, 1)
    assert.ok(r.st.calls.some((c) => c.startsWith('ditto --noqtn ')))
    r.st.runReply = { ok: false, why: 'tampered' }
    assert.deepEqual(await cua.request(['click', '@s1:e1'], live()), { ok: false, message: 'Boathouse Computer Use refused a modified agent-desktop binary; it will be reinstalled.' })
    r.st.runReply = { ok: true, exitCode: 0, stdout: 'fine' }
    assert.equal((await cua.request(['status'], live())).ok, true)
    assert.equal(r.st.dittos, 2, 'reinstalled although version and executable matched')
    assert.equal(r.st.quitSeen, 1)
    assert.equal((await cua.request(['status'], live())).ok, true)
    assert.equal(r.st.dittos, 2, 'only once')
  } finally { r.cleanup() }
})
