import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { notOwn, attribute, descends, io, parseEnvPs, parseEnviron, parseLsof, parsePpid, sessionPorts } from './ports.js'

const PPID = '  100 50\n  200 1\n  300 1\n   50 1\n'

const LSOF = ['p100', 'cnode', 'n*:3000', 'n[::]:3000', 'p200', 'cTabs\\x20Helper', 'n127.0.0.1:4000', 'p300', 'cpython3.13', 'n[::1]:24287', 'n127.0.0.1:24288', ''].join('\n')
const PS = [
  '  100 node server.js PATH=/usr/bin HOME=/Users/x BOATHOUSE_CC_SESSION=sess-a LANG=en_US.UTF-8',
  '  200 /Applications/Tabs.app/Contents/Frameworks/Tabs Helper PATH=/usr/bin',
  '  300 python3 -m http.server BOATHOUSE_CC_SESSION=sess-b XBOATHOUSE_CC_SESSION=nope',
  '',
].join('\n')

test('lsof -F output: one row per pid and port, escaped names decoded, ipv4 and ipv6 merged', () => {
  assert.deepEqual(parseLsof(LSOF), [
    { pid: 100, command: 'node', port: 3000 },
    { pid: 200, command: 'Tabs Helper', port: 4000 },
    { pid: 300, command: 'python3.13', port: 24287 },
    { pid: 300, command: 'python3.13', port: 24288 },
  ])
})

test('ps -E output: only pids whose environment carries the marker, as a whole word', () => {
  assert.deepEqual([...parseEnvPs(PS)], [[100, 'sess-a'], [300, 'sess-b']])
})

test("attribution keeps one session's listeners, by port", () => {
  const owners = parseEnvPs(PS)
  assert.deepEqual(attribute(parseLsof(LSOF), owners, 'sess-b'), [{ port: 24287, pid: 300, process: 'python3.13' }, { port: 24288, pid: 300, process: 'python3.13' }])
  assert.deepEqual(attribute(parseLsof(LSOF), owners, 'sess-a'), [{ port: 3000, pid: 100, process: 'node' }])
  assert.deepEqual(attribute(parseLsof(LSOF), owners, 'nobody'), [])
})

test('sessionPorts scans once for several reads, and asks ps once for the pids it has not seen', async () => {
  const calls: string[] = []
  const real = io.run, platform = io.platform
  io.platform = 'darwin' // the fake answers ps
  io.run = async (f, a) => { calls.push(`${f} ${a.includes('-p') ? a[a.indexOf('-p') + 1] : a.includes('-axo') ? 'tree' : ''}`.trim()); return f === 'lsof' ? LSOF : a.includes('-axo') ? PPID : PS }
  try {
    assert.equal((await sessionPorts('sess-a', 50)).length, 1)
    assert.equal((await sessionPorts('sess-b', 50)).length, 0) // #12: pid 300 carries the marker but is not under our process tree: a spoof
    assert.deepEqual(calls, ['lsof', 'ps 100,200,300', 'ps tree'])
  } finally { io.run = real; io.platform = platform }
})

test('descends: a pid counts only when it is the root or sits under it', () => {
  const t = parsePpid(PPID)
  assert.deepEqual([100, 50, 200, 300].map((p) => descends(p, 50, t)), [true, true, false, false])
  assert.equal(descends(7, 50, t), false)
})

test('notOwn drops the app\'s own port and keeps the session\'s servers', () => {
  const ports = [{ port: 3000, pid: 1, process: 'node' }, { port: 4000, pid: 2, process: 'node' }]
  assert.deepEqual(notOwn(ports, 4000).map((p) => p.port), [3000])
  assert.equal(notOwn(ports, 5555).length, 2)
})

test('/proc environ: only a whole variable counts', () => {
  assert.equal(parseEnviron('PATH=/bin\0BOATHOUSE_CC_SESSION=sess-a\0LANG=C\0'), 'sess-a')
  assert.equal(parseEnviron('XBOATHOUSE_CC_SESSION=no\0NOTE=BOATHOUSE_CC_SESSION=no\0'), undefined)
  assert.equal(parseEnviron(''), undefined)
})

test("Linux: a server started with the session's marker is listed", { skip: process.platform !== 'linux' }, async () => {
  const child = spawn(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>console.log(s.address().port))"], { env: { ...process.env, BOATHOUSE_CC_SESSION: 'sess-real' }, stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    const port = Number(String(await new Promise((ok) => child.stdout!.once('data', ok))))
    await new Promise((ok) => setTimeout(ok, 2600)) // past the shared scan's TTL
    assert.deepEqual((await sessionPorts('sess-real')).map((p) => [p.port, p.pid]), [[port, child.pid]])
  } finally { child.kill() }
})
