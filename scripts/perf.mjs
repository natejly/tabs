/**
 * Same method before and after. Isolated PORT and data dir (never 4000, never ~/.boathouse).
 *
 * Cold start: Electron spawn until the chat composer is in the DOM. Median of 3 fresh data dirs.
 * TTFT: fake provider, SSE until the first assistant_text token. Warmup discarded.
 * Each sample waits until the agent is idle first, so it is a fresh turn, not a message
 * that arrives while the previous reply is still streaming (that path still uses the burst window).
 * RSS: server process KB, idle after those turns, then with 3 host_shell approvals waiting.
 * Electron main RSS: sampled once the composer is up, before quit (median of the 3 cold starts).
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from '../packages/desktop/node_modules/@playwright/test/index.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktopDir = join(root, 'packages/desktop')
const serverDir = join(root, 'packages/server')
const label = process.argv[2] || 'run'

// A set var is not replaced by the server's .env load, and an empty string is no key.
const KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'FIREWORKS_API_KEY', 'CLAUDE_KEY', 'BRAVE_API_KEY']
const isolated = (extra) => {
  const env = { ...process.env, ...extra }
  for (const k of KEYS) env[k] = ''
  return env
}

const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function freePort() {
  for (let i = 0; i < 40; i++) {
    const port = 47000 + Math.floor(Math.random() * 1999)
    const ok = await new Promise((res) => {
      const s = createServer().once('error', () => res(false)).listen(port, '127.0.0.1', () => s.close(() => res(true)))
    })
    if (ok) return port
  }
  throw new Error('no free port')
}

function psRows() {
  return execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 8_000_000 })
    .trim().split('\n').map((line) => {
      const m = /^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line.trim())
      return m ? { pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), command: m[4] } : null
    }).filter(Boolean)
}

function descendants(pid) {
  const rows = psRows()
  const out = []
  const walk = (id) => { for (const r of rows) if (r.ppid === id) { out.push(r); walk(r.pid) } }
  walk(pid)
  return out
}

const rssOf = (pid) => {
  const row = psRows().find((r) => r.pid === pid)
  if (!row) throw new Error(`pid ${pid} gone`)
  return row.rss
}

async function coldOnce() {
  const dir = mkdtempSync(join(tmpdir(), 'bh-perf-cold-'))
  const port = await freePort()
  const t0 = Date.now()
  const app = await electron.launch({
    args: [desktopDir, `--user-data-dir=${join(dir, 'user')}`],
    cwd: desktopDir,
    env: isolated({
      PORT: String(port),
      BOATHOUSE_DATA_ROOT: join(dir, 'data'),
      BOATHOUSE_FAKE_PROVIDER: '1',
      BOATHOUSE_NO_DAEMON: '1',
      BOATHOUSE_NO_FOCUS: '1',
    }),
  })
  try {
    const page = await app.firstWindow()
    await page.locator('textarea[aria-label="Message"]').waitFor({ timeout: 60_000 })
    const coldMs = Date.now() - t0
    const mainPid = app.process().pid
    const mainRss = rssOf(mainPid)
    return { coldMs, mainRss, mainPid }
  } finally {
    const pid = app.process().pid
    await app.close().catch(() => {})
    try { process.kill(pid, 'SIGTERM') } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true })
  }
}

function parseFrames(buf) {
  const frames = []
  let rest = buf
  for (;;) {
    const i = rest.indexOf('\n\n')
    if (i < 0) break
    const raw = rest.slice(0, i)
    rest = rest.slice(i + 2)
    let event = 'message', data = ''
    for (const line of raw.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (data) frames.push({ event, data })
  }
  return { frames, rest }
}

async function api(url, token, method, path, body) {
  const r = await fetch(url + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${await r.text()}`)
  return r.json()
}

async function ttftOnce(url, token, agentId) {
  const messageId = `p${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`
  const ac = new AbortController()
  const res = await fetch(`${url}/events`, { headers: { authorization: `Bearer ${token}` }, signal: ac.signal })
  if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const found = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error('sse closed')
      buf += dec.decode(value, { stream: true })
      const parsed = parseFrames(buf)
      buf = parsed.rest
      for (const f of parsed.frames) {
        if (f.event !== 'entry') continue
        const e = JSON.parse(f.data)
        // Replay sends older replies immediately. Only the token for this send counts.
        if (e.agentId === agentId && e.body?.kind === 'assistant_text' && e.body.replyTo === messageId && e.body.text?.trim()) return
      }
    }
  })()
  const t0 = Date.now()
  await api(url, token, 'POST', '/api/sendPrompt', { agentId, messageId, text: 'ping hello there' })
  let timer
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('ttft timeout')), 20_000) })
  try {
    await Promise.race([found, timeout])
  } finally {
    clearTimeout(timer)
    ac.abort()
  }
  return Date.now() - t0
}

async function serverPhase() {
  const dir = mkdtempSync(join(tmpdir(), 'bh-perf-srv-'))
  const data = join(dir, 'data')
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const script = join(dir, 'fake.json')
  writeFileSync(script, '{}')
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: serverDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: isolated({
      PORT: String(port),
      BOATHOUSE_DATA_ROOT: data,
      BOATHOUSE_FAKE_PROVIDER: '1',
      BOATHOUSE_FAKE_SCRIPT: script,
    }),
  })
  let log = ''
  const capLog = (b) => { log = (log + b).slice(-4000) }
  child.stdout.on('data', capLog)
  child.stderr.on('data', capLog)
  try {
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(`${url}/health`)).ok) break } catch { /* starting */ }
      if (child.exitCode != null) throw new Error(`server exited\n${log}`)
      await sleep(250)
    }
    const token = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')).token
    const main = (await api(url, token, 'GET', '/api/agents')).find((a) => a.isMain) ?? (await api(url, token, 'GET', '/api/agents'))[0]
    const untilIdle = async (id) => {
      for (let i = 0; i < 40; i++) {
        const a = (await api(url, token, 'GET', '/api/agents')).find((x) => x.id === id)
        if (a?.status === 'idle') return
        await sleep(100)
      }
    }
    await ttftOnce(url, token, main.id) // warmup
    await untilIdle(main.id)
    const samples = []
    for (let i = 0; i < 3; i++) {
      samples.push(await ttftOnce(url, token, main.id))
      await untilIdle(main.id)
    }
    for (let i = 0; i < 40; i++) {
      const a = (await api(url, token, 'GET', '/api/agents')).find((x) => x.id === main.id)
      if (a?.status === 'idle') break
      await sleep(100)
    }
    await sleep(300)
    const idleRss = rssOf(child.pid)
    const settings = await api(url, token, 'GET', '/api/settings')
    await api(url, token, 'PUT', '/api/settings', { ...settings, assistant: { ...settings.assistant, decide: false }, approvalModes: { ...settings.approvalModes, box_shell: 'needs-approval' } })
    writeFileSync(script, JSON.stringify({ hold: { match: 'holdjob', tool: 'box_shell', input: { command: 'sleep 30' } } }))
    const ids = [main.id]
    for (let i = 0; i < 2; i++) ids.push((await api(url, token, 'POST', '/api/agents', { name: `Job ${i}` })).id)
    await Promise.all(ids.map((id, n) => api(url, token, 'POST', '/api/sendPrompt', { agentId: id, messageId: `j${n}`, text: 'holdjob please' })))
    for (let i = 0; i < 100; i++) {
      const agents = await api(url, token, 'GET', '/api/agents')
      if (ids.every((id) => agents.find((a) => a.id === id)?.status === 'waiting')) break
      await sleep(100)
    }
    const agents = await api(url, token, 'GET', '/api/agents')
    const statuses = Object.fromEntries(ids.map((id) => [id.slice(0, 8), agents.find((a) => a.id === id)?.status ?? 'missing']))
    const waiting = ids.filter((id) => agents.find((a) => a.id === id)?.status === 'waiting').length
    const active = ids.filter((id) => { const s = agents.find((a) => a.id === id)?.status; return s === 'waiting' || s === 'working' || s === 'thinking' }).length
    await sleep(200)
    const jobsRss = rssOf(child.pid)
    return { ttftMs: samples, ttftMedian: median(samples), idleRss, jobsRss, waiting, active, statuses, serverPid: child.pid }
  } finally {
    child.kill('SIGTERM')
    await sleep(200)
    try { child.kill('SIGKILL') } catch { /* gone */ }
    rmSync(dir, { recursive: true, force: true })
  }
}

const colds = []
if (process.env.SKIP_COLD !== '1') {
  for (let i = 0; i < 3; i++) {
    colds.push(await coldOnce())
    console.log(`cold ${i + 1}`, colds[i].coldMs, 'ms', 'mainRss', colds[i].mainRss)
  }
}
const server = await serverPhase()
const report = {
  label,
  coldMs: colds.map((c) => c.coldMs),
  coldMedian: median(colds.map((c) => c.coldMs)),
  mainRssIdle: colds.map((c) => c.mainRss),
  mainRssMedian: median(colds.map((c) => c.mainRss)),
  ...server,
}
console.log(JSON.stringify(report, null, 2))
writeFileSync(`/tmp/bh-perf-${label}.json`, JSON.stringify(report, null, 2))
