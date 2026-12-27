import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { healthProof, readCliToken } from '@boathouse/protocol/serverproof'
import { isMainUrl } from '../mainWindow'
import { spawnServer } from '../serverProc'
import { SHOWN_CHAT } from '../shownChat'



/**
 * Auto-reconnect, end to end, with fault injection. A real server process and a real Electron app, with a TCP proxy in between so the link can be cut, blackholed or reset
 * while the server is untouched, and the server itself killed and restarted on the same port. Nothing here clicks Retry or reloads: every scenario must heal alone.
 * Each scenario prints a `RECOVERY |` line (seconds from "the link or server is back" to each stream being live and the event on screen) that the PR table is made from.
 * Runs once (large-dark project): it owns its app and server, so the size/theme matrix adds nothing.
 */
const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(here, '../..')
const serverDir = join(here, '../../../server')
const SCRATCH = process.env.RECOVERY_LOG // optional file the RECOVERY lines are also appended to

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
async function freePort(): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = 47000 + Math.floor(Math.random() * 1990)
    const ok = await new Promise<boolean>((r) => { const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))) })
    if (ok) return port
  }
  throw new Error('no free port')
}

type Kind = 'main' | 'renderer' | 'tab' | 'other'
interface Stream { kind: Kind; path: string; openedAt: number; firstByteAt?: number; closedAt?: number }
type Mode = 'pass' | 'hold' | 'discard'
interface Pair { c: Socket; u: Socket; held: { toServer: Buffer[]; toClient: Buffer[] }; stream?: Stream; /** A question to /health that is held. */ answer?: () => void }

/** The fault injector: app -> proxy -> server. `hold` buffers both directions (what a dead path does to TCP: retransmits, nothing lost); `discard` drops bytes while the sockets stay open (a NAT that forgot the flow, after sleep). */
class Proxy {
  mode: Mode = 'pass'
  streams: Stream[] = []
  private pairs = new Set<Pair>()
  private srv: Server
  constructor(private target: number) {
    this.srv = createServer((c) => this.accept(c))
  }
  listen(port: number): Promise<void> { return new Promise((r) => this.srv.listen(port, '127.0.0.1', () => r())) }
  close(): void { this.srv.close(); this.resetAll() }
  private accept(c: Socket): void {
    const u = connect({ host: '127.0.0.1', port: this.target })
    const pair: Pair = { c, u, held: { toServer: [], toClient: [] } }
    this.pairs.add(pair)
    let upReady = false
    const pending: Buffer[] = []
    const gone = () => { this.pairs.delete(pair); if (pair.stream && !pair.stream.closedAt) pair.stream.closedAt = Date.now(); c.destroy(); u.destroy() }
    c.on('error', gone); u.on('error', gone); c.on('close', gone); u.on('close', gone)
    u.on('connect', () => { upReady = true; for (const b of pending.splice(0)) u.write(b) })
    const toServer = (b: Buffer) => { if (upReady) u.write(b); else pending.push(b) }
    c.on('data', (b) => {
      const head = b.subarray(0, 300).toString('latin1')
      // The app takes only a server that proves it is the one on the port asked, and the real one listens on another: the proxy stands in for it here, with the folder's own token.
      const asked = /^GET \/health\?proof=(\w+) HTTP/.exec(head)
      if (asked && this.mode !== 'discard') {
        const answer = () => {
          const data = join(root, 'data'), body = JSON.stringify({ ok: true, dataRootId: dataRootId(data), proof: healthProof(readCliToken(data)!, c.localPort!, asked[1]!) })
          c.end(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`)
        }
        if (this.mode === 'pass') answer(); else pair.answer = answer
        return
      }
      const m = /^GET (\S+) HTTP/.exec(head)
      if (m && (m[1]!.startsWith('/events') || m[1]!.includes('/events/stream'))) {
        const path = m[1]!
        const kind: Kind = path.includes('/events/stream') ? 'tab' : path.includes('ticket=') ? 'renderer' : 'main'
        pair.stream = { kind, path, openedAt: Date.now() }
        this.streams.push(pair.stream)
      }
      if (this.mode === 'pass') toServer(b)
      else if (this.mode === 'hold') pair.held.toServer.push(b)
    })
    u.on('data', (b) => {
      if (pair.stream && !pair.stream.firstByteAt && this.mode === 'pass') pair.stream.firstByteAt = Date.now()
      if (this.mode === 'pass') c.write(b)
      else if (this.mode === 'hold') pair.held.toClient.push(b)
    })
  }
  /** Back to normal: held bytes go through in order. Anything discarded stays lost. */
  pass(): void {
    this.mode = 'pass'
    for (const p of this.pairs) {
      p.answer?.()
      p.answer = undefined
      for (const b of p.held.toServer.splice(0)) p.u.write(b)
      for (const b of p.held.toClient.splice(0)) { if (p.stream && !p.stream.firstByteAt) p.stream.firstByteAt = Date.now(); p.c.write(b) }
    }
  }
  resetAll(): void { for (const p of [...this.pairs]) { p.c.resetAndDestroy(); p.u.destroy() } }
  /** Streams of `kind` opened at or after `t` that have received a byte. */
  liveSince(kind: Kind, t: number): Stream | undefined { return this.streams.find((s) => s.kind === kind && s.firstByteAt && s.firstByteAt >= t && !s.closedAt) }
  open(kind: Kind): number { return this.streams.filter((s) => s.kind === kind && s.firstByteAt && !s.closedAt).length }
}

let root = '', serverPort = 0, proxyPort = 0, token = '', server: ChildProcess | undefined
let proxy: Proxy, app: ElectronApplication, page: Page
const serverUrl = () => `http://127.0.0.1:${serverPort}`
const direct = (path: string, init: RequestInit = {}) => fetch(serverUrl() + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers as Record<string, string>) } })
const json = async <T = any>(path: string, init?: RequestInit): Promise<T> => { const r = await direct(path, init); if (!r.ok) throw new Error(`${init?.method ?? 'GET'} ${path}: ${r.status} ${await r.text()}`); return r.json() as Promise<T> }
const serverEnv = (): Record<string, string> => ({ PORT: String(serverPort), BOATHOUSE_E2E_CLEANUP: root, BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_CODE_MEM_LEVEL: '100', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' })

/** The server process is ours (spawned here, killed by handle): never a pattern kill. */
function startServer(): void { server = spawnServer(serverDir, serverEnv()) }
async function killServer(): Promise<void> {
  const s = server
  if (!s || s.exitCode !== null || s.signalCode) return
  const exited = new Promise<void>((r) => s.once('exit', () => r()))
  s.kill('SIGKILL')
  await exited
}
async function healthy(): Promise<number> {
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(1000) })).ok) return Date.now() } catch { /* not yet */ }
    await sleep(100)
  }
  throw new Error('server did not come back')
}

let bot = '', botName = 'Bot 01'
const chat = () => page.getByRole('region', { name: /Chat with/ })
let nth = 0
const marker = (what: string) => `${what}-${Date.now().toString(36)}-${nth++}`
const post = (text: string, messageId = crypto.randomUUID()) => json('/api/sendPrompt', { method: 'POST', body: JSON.stringify({ agentId: bot, messageId, text }) })
/** Owner entries on the server whose text is exactly `text` (the echo reply is a different row). */
async function serverCount(text: string): Promise<number> {
  const t = await json<{ entries: { body: { kind: string; text?: string } }[] }>(`/api/agents/${bot}/transcript?limit=200`)
  return t.entries.filter((e) => e.body.text === text).length
}
const uiCount = (text: string) => chat().getByText(text, { exact: true }).count()
/** Polls until `fn` is true; resolves with the time it first was (checked every 50 ms), or throws at `limit`. */
async function until(what: string, fn: () => boolean | Promise<boolean>, limit = 90_000): Promise<number> {
  const end = Date.now() + limit
  for (;;) {
    if (await Promise.resolve(fn()).catch(() => false)) return Date.now()
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`)
    await sleep(50)
  }
}

interface Result { scenario: string; renderer: number; main: number; ui: number; strip?: number; extra?: string }
const results: Result[] = []
function report(r: Result): void {
  const s = (ms: number) => (Number.isFinite(ms) ? (ms / 1000).toFixed(1) + 's' : 'n/a')
  const line = `RECOVERY | ${r.scenario} | renderer stream ${s(r.renderer)} | main stream ${s(r.main)} | event on screen ${s(r.ui)} | strip gone ${s(r.strip ?? NaN)}${r.extra ? ` | ${r.extra}` : ''}`
  results.push(r)
  console.log(line)
  if (SCRATCH) appendFileSync(SCRATCH, line + '\n')
}

/** Everything the app does after `back` (the instant the link or server returned), with no help from the test. */
async function recoverFrom(scenario: string, back: number, gap: string, limits: { stream: number; ui: number }, extra?: () => string, rode = false): Promise<void> {
  // `rode`: the connection was never dropped (a pause shorter than the watchdog), so no new stream is expected; only the event and the strip count.
  const rend = rode ? NaN : await until('renderer stream live again', () => !!proxy.liveSince('renderer', back - 30), 60_000)
  const main = rode ? NaN : await until('main-process stream live again', () => !!proxy.liveSince('main', back - 30), 60_000)
  const ui = await until(`"${gap}" on screen`, async () => (await uiCount(gap)) > 0, 60_000)
  const strip = await until('the Reconnecting strip is gone', async () => (await page.getByText('Reconnecting…').count()) === 0, 30_000)
  await sleep(1500) // a duplicate replay would land by now
  report({ scenario, renderer: rend - back, main: main - back, ui: ui - back, strip: strip - back, extra: extra?.() })
  expect(await uiCount(gap), 'the event shows exactly once on screen').toBe(1)
  expect(await serverCount(gap), 'and exactly once on the server').toBe(1)
  if (!rode) {
    expect.soft(rend - back, `${scenario}: renderer stream back within ${limits.stream}ms`).toBeLessThanOrEqual(limits.stream)
    expect.soft(main - back, `${scenario}: main stream back within ${limits.stream}ms`).toBeLessThanOrEqual(limits.stream)
  }
  expect.soft(ui - back, `${scenario}: event on screen within ${limits.ui}ms`).toBeLessThanOrEqual(limits.ui)
  expect.soft(strip - back, `${scenario}: strip gone within ${limits.ui}ms`).toBeLessThanOrEqual(limits.ui)
}

/** Start from a healthy link: server up, proxy passing, both streams live, strip clear. */
async function steady(): Promise<void> {
  proxy.pass()
  if (!server || server.exitCode !== null || server.signalCode) startServer()
  await healthy()
  await until('renderer stream live', () => proxy.open('renderer') > 0, 60_000)
  await until('main stream live', () => proxy.open('main') > 0, 60_000)
  await expect(page.getByText('Reconnecting…')).toHaveCount(0, { timeout: 30_000 })
  await expect(chat()).toBeVisible()
  await page.keyboard.press('Escape')
}


test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'large-dark', 'one run is enough: this spec owns its app and server')
  test.setTimeout(180_000)
  root = mkdtempSync(join(tmpdir(), 'boathouse-reconnect-'))
  mkdirSync(join(root, 'data'), { recursive: true })
  serverPort = await freePort(); proxyPort = await freePort()
  startServer()
  await healthy()
  token = JSON.parse(readFileSync(join(root, 'data', 'server.json'), 'utf8')).token as string
  await json('/api/onboarding/complete', { method: 'POST' })
  bot = (await json<{ id: string }>('/api/agents', { method: 'POST', body: JSON.stringify({ name: botName }) })).id
  proxy = new Proxy(serverPort)
  await proxy.listen(proxyPort)
  app = await electron.launch({
    args: [desktopDir, `--user-data-dir=${join(root, 'user')}`],
    env: { ...process.env, PORT: String(proxyPort), BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' } as Record<string, string>,
  })
  for (let i = 0; i < 120 && !page; i++) { page = app.windows().find((p) => p.url() !== '' && p.url() !== 'about:blank' && isMainUrl(p.url()))!; if (!page) await sleep(250) }
  if (!page) throw new Error('main window did not open')
  await page.setViewportSize({ width: 1600, height: 1000 }).catch(() => {})
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  await expect(chat()).toBeVisible()
})
test.afterAll(async () => {
  proxy?.close()
  await killServer()
  await Promise.race([app?.close().catch(() => {}), sleep(15_000)])
  if (root) rmSync(root, { recursive: true, force: true })
  console.log(`RECOVERY SUMMARY\n${results.map((r) => `${r.scenario}: renderer ${(r.renderer / 1000).toFixed(1)}s, main ${(r.main / 1000).toFixed(1)}s, on screen ${(r.ui / 1000).toFixed(1)}s`).join('\n')}`)
})
test.beforeEach(async () => { if (page) await steady() })

for (const down of [3, 30]) {
  test(`1. the server is killed and restarted after ${down}s`, async () => {
    test.setTimeout(150_000)
    await killServer()
    await sleep(down * 1000)
    if (down >= 10) await expect(page.getByText('Reconnecting…'), 'the strip tells the owner').toBeVisible()
    startServer()
    const back = await healthy()
    const gap = marker('gap-restart') // produced the moment the server is back, before the app has had a chance to reconnect
    await post(gap)
    await recoverFrom(`1. server killed, back after ${down}s`, back, gap, { stream: 5000, ui: 5000 })
  })
}

for (const secs of [10, 60]) {
  test(`2. a blackhole (packets dropped, sockets stay open) for ${secs}s`, async () => {
    test.setTimeout(180_000)
    proxy.mode = 'hold'
    const start = Date.now()
    const gap = marker('gap-blackhole')
    await post(gap) // the server produces it; the link cannot carry it
    let detected = NaN
    if (secs > 50) {
      // the stall watchdog (3 missed 15s pings = 45s) must notice a socket that looks open
      await until('the app abandons the dead stream', () => proxy.streams.some((s) => s.kind === 'renderer' && s.closedAt && s.closedAt > start), 55_000)
      detected = Date.now() - start
      expect(detected, 'watchdog fires within 45s + 5s').toBeLessThanOrEqual(50_000)
    }
    await sleep(Math.max(0, secs * 1000 - (Date.now() - start)))
    const back = Date.now()
    proxy.pass()
    await recoverFrom(`2. blackhole ${secs}s`, back, gap, { stream: 5000, ui: 5000 }, () => (Number.isFinite(detected) ? `dead stream detected after ${(detected / 1000).toFixed(0)}s` : 'rode it out, no reconnect needed'), secs < 40)
  })
}

test('3. a clean close of the connection (RST)', async () => {
  const back = Date.now()
  proxy.resetAll()
  const gap = marker('gap-rst')
  await post(gap)
  await recoverFrom('3. connection reset (RST)', back, gap, { stream: 5000, ui: 5000 })
})

test('4. a message sent while disconnected is auto-delivered exactly once', async ({}, info) => {
  test.setTimeout(150_000)
  info.annotations.push({ type: 'allow-console-error', description: 'Failed to load resource' })
  await killServer()
  await expect(page.getByText('Reconnecting…')).toBeVisible({ timeout: 15_000 })
  const text = marker('offline-send')
  const box = chat().getByLabel('Message', { exact: true })
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`).first(), 'it sits in the outbox as Not sent').toBeVisible({ timeout: 20_000 })
  await sleep(20_000) // long enough for the outbox backoff to grow (2s, 4s, 8s)
  startServer()
  const back = await healthy()
  const rend = await until('renderer stream live again', () => !!proxy.liveSince('renderer', back - 30), 60_000)
  const delivered = await until('delivered to the server', async () => (await serverCount(text)) >= 1, 60_000)
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`), 'no Not sent bubble left').toHaveCount(0, { timeout: 10_000 })
  await sleep(2500)
  report({ scenario: '4. message sent while disconnected (20s down)', renderer: rend - back, main: NaN, ui: delivered - back, extra: 'ui = delivered on server' })
  expect(await serverCount(text), 'exactly once on the server').toBe(1)
  expect(await uiCount(text), 'exactly once on screen').toBe(1)
  expect(delivered - back, 'delivered within 5s of the server returning').toBeLessThanOrEqual(5000)
})

test('5. a Claude Code session tab keeps updating through drops', async () => {
  test.setTimeout(240_000)
  const repo = join(mkdtempSync(join(tmpdir(), 'cc-recon-')), 'repo'); mkdirSync(repo)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  const s = await json<{ id: string }>('/api/claude-code/sessions', { method: 'POST', body: JSON.stringify({ engine: 'claude-code', path: repo, workspace: 'current', prompt: 'start' }) })
  const say = (text: string) => json(`/api/claude-code/sessions/${s.id}/send`, { method: 'POST', body: JSON.stringify({ text }) })
  await page.keyboard.press('ControlOrMeta+i').catch(() => {})
  // open the session's tab from the Sessions panel (same path the owner uses)
  const { openSessionTab } = await import('../stage')
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const live = (t: number) => !!proxy.liveSince('tab', t)
  await until('tab stream live', () => proxy.open('tab') > 0, 30_000)

  // The session says something while the link is down (the server is fine; the app cannot hear it), then the link returns: the tab must catch up from its cursor, once.
  const probe = async (label: string, fault: () => void, holdMs: number, limit: number): Promise<void> => {
    const text = marker(label)
    fault()
    await say(text)
    await sleep(holdMs)
    const back = Date.now()
    proxy.pass()
    const seen = await until(`${label}: tab shows "${text}"`, async () => ((await tab.locator('.ct-scroll').innerText()).includes(`Fake session got: ${text}`)), 60_000)
    const tabStream = await until(`${label}: tab stream live`, () => live(back - 30), 30_000)
    await sleep(1500)
    expect(await tab.locator('.ct-scroll').getByText(`Fake session got: ${text}`).count(), 'shown once').toBe(1)
    report({ scenario: `5. claude-code tab, ${label}`, renderer: NaN, main: NaN, ui: seen - back, extra: `tab stream ${((tabStream - back) / 1000).toFixed(1)}s` })
    expect.soft(seen - back, `${label}: the tab updates within ${limit}ms`).toBeLessThanOrEqual(limit)
    // and it keeps updating afterwards
    const after = marker(`${label}-after`)
    await say(after)
    await expect(tab.locator('.ct-scroll')).toContainText(`Fake session got: ${after}`, { timeout: 5000 })
  }
  await probe('RST', () => proxy.resetAll(), 0, 5000)
  await probe('blackhole 50s (tab watchdog)', () => { proxy.mode = 'hold' }, 50_000, 5000)
  await probe('second RST', () => proxy.resetAll(), 0, 5000)
})

test('6. simulated laptop sleep: resume, online and focus wake the streams at once', async () => {
  test.setTimeout(120_000)
  // The path went away while the machine slept: bytes vanish, sockets still look open, and the watchdog (45s) has not fired.
  proxy.mode = 'discard'
  const gap = marker('gap-sleep')
  await post(gap)
  await sleep(8000)
  const back = Date.now()
  proxy.pass()
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume') })
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('focus')) })
  await recoverFrom('6. laptop sleep (resume + online + focus)', back, gap, { stream: 5000, ui: 5000 })
})

test('7. the server restarts during a long backoff', async () => {
  test.setTimeout(180_000)
  await killServer()
  await sleep(60_000) // far past the point where the backoff stops growing
  startServer()
  const back = await healthy()
  const gap = marker('gap-backoff')
  await post(gap)
  await recoverFrom('7. server back after 60s (backoff at its cap)', back, gap, { stream: 8000, ui: 8000 })
})

