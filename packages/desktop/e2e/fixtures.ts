import { test as base, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainUrl } from './mainWindow'
import { spawnServer } from './serverProc'
import { writeFakeScript } from '../../../scripts/genui-bench/golden'
import { OPEN_LOG } from './openInChromeStub'
import { showChat } from './stage'
import { shownChat, SHOWN_CHAT } from './shownChat'


/** Codex is always the scripted fake (server/src/plugins/codex-cli/fakecodex.mjs) in an isolated HOME and CODEX_HOME: never the owner's `codex`, config or sign-in. Set here for the same reason as OpenCode above. */
export const CODEX_BIN = join(dirname(fileURLToPath(import.meta.url)), '../../server/src/plugins/codex-cli/fakecodex.mjs')
export const CODEX_HOME = mkdtempSync(join(tmpdir(), 'codex-e2e-'))
process.env.BOATHOUSE_CODEX_BIN = CODEX_BIN
process.env.BOATHOUSE_CODEX_HOME = CODEX_HOME
export const CODEX_HOME_LOG = join(CODEX_HOME, 'codex-home.jsonl') // fakecodex logs the CODEX_HOME it ran under; set here so a worker's server started by an earlier spec has it too (feat-engine-accounts)
process.env.FAKE_CODEX_HOME_LOG = CODEX_HOME_LOG

/** Cursor is always the scripted fake (server/src/plugins/cursor-cli/fakecursor.mjs) in its own HOME: never the owner's `cursor-agent`, ~/.cursor or Cursor sign-in. */
export const CURSOR_BIN = join(dirname(fileURLToPath(import.meta.url)), '../../server/src/plugins/cursor-cli/fakecursor.mjs')
process.env.BOATHOUSE_CURSOR_BIN = CURSOR_BIN
process.env.BOATHOUSE_CURSOR_HOME = mkdtempSync(join(tmpdir(), 'cursor-e2e-'))

/** Where an agent-driven preview's proxy points in e2e (production: nothing listens). feat-browser-preview-drive.spec.ts listens here and records what arrives. */
export const PREVIEW_PROXY = '127.0.0.1:5198'

/** The owner's native Claude Code and Codex transcript folders, faked: every worker's server (and app) reads sessions to import from here, never from the real ~/.claude or ~/.codex. Specs write their own transcripts into it. */
export const IMPORT_HOME = mkdtempSync(join(tmpdir(), 'import-e2e-'))
process.env.CLAUDE_CONFIG_DIR = join(IMPORT_HOME, '.claude')
process.env.CODEX_HOME = join(IMPORT_HOME, '.codex')

export type Env = { size: { width: number; height: number }; theme: 'light' | 'dark' | 'midnight'; keys: boolean; /** The test seam that lets Bot web tabs reach 127.0.0.1 (default on). Off = production's address guard. */ loopback: boolean }
const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(here, '..')
const serverDir = join(here, '../../server')

/** The main window, not the Quick panel: wait until a window with a loaded, non-quick URL exists. */
async function mainWindow(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 120; i++) {
    const w = app.windows().find((p) => p.url() !== '' && p.url() !== 'about:blank' && isMainUrl(p.url()))
    if (w) return w
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('main window did not open')
}

/** A free port in the allowed 47000-48999 range. */
async function freePort(): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = 48000 + Math.floor(Math.random() * 990)
    const ok = await new Promise<boolean>((r) => {
      const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true)))
    })
    if (ok) return port
  }
  throw new Error('no free port')
}

/** Provider keys the throwaway server and app see. keys:false blanks every one (an empty string counts as set, so server/src/config.ts loadEnvFiles never refills it from a .env in cwd, the repo or its parent folder); the fresh BOATHOUSE_DATA_ROOT has no stored key and no data-root .env. */
const keyEnv = (keys: boolean): Record<string, string> => keys
  ? { ANTHROPIC_API_KEY: 'sk-ant-fake', OPENAI_API_KEY: 'sk-fake' }
  : { ANTHROPIC_API_KEY: '', CLAUDE_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '', BRAVE_API_KEY: '' }

const LONG = 'Quarterly Financial Reconciliation and Audit Assistant for the North-West Regional Office'

async function seed(url: string, token: string, theme: string) {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), theme, showBotToolCalls: true, composerControls: 'full' }) // tool rows are hidden by default, and mode, model and context sit in the + menu; the specs here were written with them shown, as an owner gets from Settings > Chat
  await call('POST', '/api/onboarding/complete')
  // Bot computers are off by default since #637 (Code mode is on again since #640), and most specs script box_* tools to raise an approval card: seed every Bot with them on, as an owner would from Settings > Connections. The server here is offline (fake provider), so no runtime or image build starts.
  const mk = async (name: string): Promise<string> => {
    const a = await call('POST', '/api/agents', { name })
    await call('PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'computer'])] })
    return a.id
  }
  const ids: string[] = []
  for (let i = 1; i <= 24; i++) ids.push(await mk(i === 3 ? LONG : i === 4 ? 'Ünïcödé 机器人 Bot' : `Bot ${String(i).padStart(2, '0')}`))
  const throwaway = await mk('Throwaway')
  await call('POST', '/api/crews', { memberIds: ids.slice(5, 9), name: 'Crew' })
  await call('POST', '/api/files', { agentId: ids[0], name: 'notes.md', text: '# Notes\n\n' + 'A line of text.\n\n'.repeat(40) })
  await call('POST', '/api/files', { agentId: ids[0], name: 'notes.txt', text: 'Plain text notes.\n\nEditable content here.\n\n' + 'A line.\n\n'.repeat(10) })
  for (let i = 1; i <= 6; i++) await call('POST', '/api/files', { agentId: ids[0], name: `extra-${i}.md`, text: `# Extra ${i}` })
  return { botIds: ids, throwaway }
}

/** Agent fields a spec can change through PATCH /api/agents/:id and leave behind (the roster and its server are shared by every spec of a worker). */
const AGENT_STATE = ['name', 'emoji', 'color', 'instructions', 'model', 'approvalModes', 'plugins', 'skills', 'hidden', 'archived', 'pauseBotMessages', 'planMode', 'codeRunsOn', 'codingEngine', 'skipPermissions', 'autonomy', 'autoMode', 'allowTools', 'ambition', 'proactivity', 'role', 'blade', 'badge'] as const
const hdr = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })
async function snapshotState(url: string, token: string): Promise<Baseline> {
  const settings = await (await fetch(`${url}/api/settings`, { headers: hdr(token) })).json()
  const agents = new Map<string, Record<string, unknown>>()
  for (const a of await (await fetch(`${url}/api/agents`, { headers: hdr(token) })).json() as Record<string, unknown>[]) agents.set(a.id as string, Object.fromEntries(AGENT_STATE.filter((k) => k in a).map((k) => [k, a[k]])))
  const crews = new Map<string, Record<string, unknown>>()
  for (const c of ((await (await fetch(`${url}/api/crews`, { headers: hdr(token) })).json()) as { crews?: Record<string, unknown>[] }).crews ?? []) crews.set(c.id as string, { name: c.name, color: c.color, memberIds: c.memberIds })
  return { settings, agents, crews, lastFile: '' }
}
/**
 * The first test of each spec file starts from the state the worker's server was seeded with: the Settings and the seeded Bots' own fields.
 * Specs share one server per worker, and a leftover (a default coding engine, a Bot's approval mode, a changed timezone) made the specs after it fail only in a full run.
 * File granularity, not per test: tests inside one file may build on each other. DIAG_LEAKS=1 prints what a file left behind.
 * Not the scripted model's script: several specs use entries an earlier spec left in it (plan and todo docks), so resetting it fails them.
 */
async function resetToBaseline(env: { url: string; token: string; baseline: Baseline }, file: string): Promise<void> {
  if (env.baseline.lastFile === file) return
  const first = env.baseline.lastFile === ''
  env.baseline.lastFile = file
  if (first) return
  const left: string[] = []
  try {
    const now = await (await fetch(`${env.url}/api/settings`, { headers: hdr(env.token) })).json() as Record<string, unknown>
    const was = env.baseline.settings as Record<string, unknown>
    const drift = Object.keys({ ...was, ...now }).filter((k) => JSON.stringify(now[k] ?? null) !== JSON.stringify(was[k] ?? null))
    if (drift.length) {
      left.push(`settings: ${drift.join(', ')}`)
      await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env.token), body: JSON.stringify(was) })
    }
    for (const a of await (await fetch(`${env.url}/api/agents`, { headers: hdr(env.token) })).json() as Record<string, unknown>[]) {
      const base = env.baseline.agents.get(a.id as string)
      if (!base) continue
      for (const k of Object.keys(base).filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(base[k] ?? null))) {
        left.push(`${a.name}.${k}`)
        await fetch(`${env.url}/api/agents/${a.id}`, { method: 'PATCH', headers: hdr(env.token), body: JSON.stringify({ [k]: base[k] }) })
      }
    }
    for (const c of ((await (await fetch(`${env.url}/api/crews`, { headers: hdr(env.token) })).json()) as { crews?: Record<string, unknown>[] }).crews ?? []) {
      const base = env.baseline.crews.get(c.id as string)
      if (!base) { left.push(`extra crew ${c.name}`); await fetch(`${env.url}/api/crews/${c.id}`, { method: 'DELETE', headers: hdr(env.token) }); continue }
      const cur = { name: c.name, color: c.color, memberIds: c.memberIds }
      if (JSON.stringify(cur) !== JSON.stringify(base)) { left.push(`crew ${base.name}`); await fetch(`${env.url}/api/crews/${c.id}`, { method: 'PATCH', headers: hdr(env.token), body: JSON.stringify(base) }) }
    }
    // A card nobody answered keeps raising the waiting list and its scrim in the next file; a phone a spec paired stays in Settings > Connections.
    for (const ap of await (await fetch(`${env.url}/api/approvals`, { headers: hdr(env.token) })).json() as { approvalId: string; actionHash: string }[]) {
      left.push('pending approval')
      await fetch(`${env.url}/api/approvals/${ap.approvalId}/resolve`, { method: 'POST', headers: hdr(env.token), body: JSON.stringify({ resolution: 'deny', actionHash: ap.actionHash }) }).catch(() => {})
    }
    // A Bot's browser (its tabs, and a hold the owner took on it) outlives the spec that drove it: Bot 05 kept co-drive's hold and the next spec's resize was refused.
    const live = ((await (await fetch(`${env.url}/api/boathouse-browser/status`, { headers: hdr(env.token) })).json()) as { browsers?: { agentId: string; name: string; held?: boolean }[] }).browsers ?? []
    for (const b of live) {
      left.push(`${b.held ? 'held ' : ''}browser ${b.name}`)
      if (b.held) await fetch(`${env.url}/api/boathouse-browser/${b.agentId}/control`, { method: 'POST', headers: hdr(env.token), body: JSON.stringify({ on: false }) }).catch(() => {})
      await fetch(`${env.url}/api/boathouse-browser/${b.agentId}/stop`, { method: 'POST', headers: hdr(env.token) }).catch(() => {})
    }
    for (const d of await (await fetch(`${env.url}/api/devices`, { headers: hdr(env.token) })).json() as { id: string; label: string; revocable?: boolean }[]) {
      if (d.revocable === false) continue
      left.push(`device ${d.label}`)
      await fetch(`${env.url}/api/devices/${d.id}`, { method: 'DELETE', headers: hdr(env.token) }).catch(() => {})
    }
  } catch { /* the server may be gone when a spec killed it on purpose */ }
  if (left.length && process.env.DIAG_LEAKS) console.log(`[leaks before ${file}] ${left.join(' | ')}`)
}

/** Throwaway server (fake provider) + real Electron app, one pair per worker (= per project). */
type Baseline = { settings: unknown; agents: Map<string, Record<string, unknown>>; crews: Map<string, Record<string, unknown>>; lastFile: string }
type WorkerFx = { env: { url: string; token: string; app: ElectronApplication; throwaway: string; errors: string[]; root: string; fakeScript: string; baseline: Baseline } }
type TestFx = { page: Page; boot: () => Promise<void> }

export const test = base.extend<TestFx & Env, WorkerFx & Env>({
  size: [{ width: 1600, height: 1000 }, { option: true, scope: 'worker' }],
  theme: ['dark', { option: true, scope: 'worker' }],
  keys: [true, { option: true, scope: 'worker' }],
  loopback: [true, { option: true, scope: 'worker' }],
  env: [async ({ size, theme, keys, loopback }, use) => {
    const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-'))
    const port = await freePort()
    const url = `http://localhost:${port}`
    mkdirSync(root, { recursive: true })
    const fakeScript = join(root, 'fake-script.json')
    writeFakeScript(fakeScript) // the scripted model answers the genui golden prompts with ui_render; any other prompt gets the usual echo
    const server: ChildProcess = spawnServer(serverDir, { PORT: String(port), BOATHOUSE_E2E_CLEANUP: root, BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_BROWSER_TEST_LOOPBACK: loopback ? '1' : '', BOATHOUSE_FAKE_SCRIPT: fakeScript, BOATHOUSE_CODE_MEM_LEVEL: '100', BOATHOUSE_CANVAS_KIT: join(desktopDir, 'out/canvas-kit/runtime.js'), ...keyEnv(keys) })
    let app: ElectronApplication | undefined
    try {
      for (let i = 0; ; i++) {
        if (i > 60) throw new Error('server did not start')
        try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not yet */ }
        await new Promise((r) => setTimeout(r, 500))
      }
      const token = JSON.parse(readFileSync(join(root, 'data', 'server.json'), 'utf8')).token as string
      const { throwaway } = await seed(url, token, theme)
      const baseline = await snapshotState(url, token)
      app = await electron.launch({
        args: [desktopDir, `--user-data-dir=${join(root, 'user')}`, ...(process.env.REAL_SITES === '1' ? ['--disable-blink-features=AutomationControlled'] : [])], // real sites: Playwright's debugging port sets navigator.webdriver, which Google rejects on its own
        env: {
          ...process.env, PORT: String(port), BOATHOUSE_DATA_ROOT: join(root, 'data'), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_LOWFX: process.env.BOATHOUSE_LOWFX ?? '0', /* headless runs draw in software, which would switch off the motion under test */ BOATHOUSE_CHROME_ROOT: join(desktopDir, 'e2e/chrome-fixture'),
          BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_BROWSER_TEST_LOOPBACK: loopback ? '1' : '', BOATHOUSE_FAKE_SCRIPT: fakeScript, BOATHOUSE_OPEN_IN_CHROME_STUB: OPEN_LOG, BOATHOUSE_PREVIEW_DEAD_PROXY: PREVIEW_PROXY, ...keyEnv(keys),
        },
      })
      await mainWindow(app)
      // A window shown without taking the focus (BOATHOUSE_NO_FOCUS, a CI desktop) is still the one under test: its page hears that it is in front on every load, or html.blurred would pause the motion the specs watch. A real focus or blur still says otherwise.
      await app.evaluate(({ app: electronApp, BrowserWindow }) => {
        const front = (w: Electron.BrowserWindow) => { w.webContents.on('did-finish-load', () => w.webContents.send('desktop:windowKey', true)); w.webContents.send('desktop:windowKey', true) }
        BrowserWindow.getAllWindows().forEach(front)
        electronApp.on('browser-window-created', (_e, w) => front(w))
      })
      await app.evaluate(({ BrowserWindow, app: electronApp }, [w, h, quiet]) => {
        const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!
        win.setMinimumSize(300, 300)
        win.setContentSize(w!, h!)
        if (quiet) {
          electronApp.setActivationPolicy?.('accessory')
          win.showInactive()
        } else win.show()
      }, [size.width, size.height, process.env.BOATHOUSE_NO_FOCUS ? 1 : 0])
      await use({ url, token, app, throwaway, errors: [], root, fakeScript, baseline })
    } finally {
      server.kill() // first: a hung app.close() must not keep the server alive (dieWithParent covers a killed worker)
      await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
      rmSync(root, { recursive: true, force: true })
    }
  }, { scope: 'worker', timeout: 120_000 }],

  page: async ({ env, theme, size }, use, testInfo) => {
    await resetToBaseline(env, testInfo.file)
    // A test of the same file may have picked another theme (feat-dark-codex's Light/Midnight): every test starts on the project's.
    try {
      const st = await (await fetch(`${env.url}/api/settings`, { headers: hdr(env.token) })).json() as { theme?: string }
      if (st.theme !== theme) await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env.token), body: JSON.stringify({ ...st, theme }) })
    } catch { /* the server may be gone when a spec killed it on purpose */ }
    const page = await mainWindow(env.app)
    // The window opened at the app's own 1280x840 on a worker's first test (the launch-time setContentSize lost to the app's window setup), and a spec may resize it: every test starts at the project's size.
    await setMainSize(env.app, page, size.width, size.height)
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight]), { message: 'the window is the project size' }).toEqual([size.width, size.height])
    const errors: string[] = []
    // A session's /events/stream and the Details panel's polled /details, /ports, /lineage, /git and /scripts: a spec that stubs fetch for a fake session cannot stub EventSource, so the 404 only means "poll instead" (and it can land during the next test's setup, before that spec's allow-console-error). Same for the Files panel's /api/files/trash and /tree of a crew a spec just deleted (the request was already in flight; the panel keeps its list), and for /api/thumb/: a 404 means "no picture, keep the icon" (thumb.ts), which a text or csv attachment always gets.
    // A spec that breaks something on purpose (a route stub that answers garbage) lists the console errors it expects: test.info().annotations.push({ type: 'allow-console-error', description: '<regex source>' }).
    const expected = (text: string) => testInfo.annotations.some((n) => n.type === 'allow-console-error' && new RegExp(n.description ?? '$^').test(text))
    const onConsole = (m: { type(): string; text(): string; location(): { url: string } }) => { if (m.type() === 'error' && !(/\/api\/(thumb\/|files\/(trash|tree)|claude-code\/sessions\/[^/]+\/(events\/stream|details|ports|lineage|git|scripts))/.test(m.location().url) && m.text().includes('404')) && !expected(m.text())) errors.push(m.text()) }
    const onErr = (e: Error) => errors.push(String(e))
    page.on('console', onConsole)
    page.on('pageerror', onErr)
    // Dev mode lives in Electron's local settings (userData), not the renderer, so it outlives reloads and spec files within the worker: reset it per test.
    // The previous test's page can still write its Stage state (tabs, Full) after the clear below and before this reload, which started a test with the Stage open and the chat hidden. This one init script, registered once per page, drops the Stage keys at the first load after the clear (no __e2e_test marker yet).
    if (!(page as unknown as { __stageReset?: boolean }).__stageReset) {
      (page as unknown as { __stageReset?: boolean }).__stageReset = true
      await page.addInitScript(() => { try { if (localStorage.getItem('__e2e_test') === null) { localStorage.removeItem('boathouse.stage'); localStorage.removeItem('boathouse.workbench') } } catch { /* */ } })
    }
    await page.evaluate(async () => { try { localStorage.clear(); sessionStorage.clear() } catch { /* */ } try { await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } })
    await page.reload()
    await page.locator('.rail').waitFor()
    // The page lives for the whole worker and Playwright cannot remove an init script, so a spec's page.addInitScript (a transcript or fetch stub) would stay live for every later spec: u1's stub of the Throwaway's transcript broke Z3's "Show previous conversation". Gate each script on a marker only this test sets; the clear above removed the last test's marker, so stale scripts are inert from here on.
    const testId = testInfo.testId
    await page.evaluate((t) => localStorage.setItem('__e2e_test', t), testId)
    // The Computer tab shows only once a Bot's box exists and CI has no container runtime: report a running box by default (page.route does not reach Electron windows, so patch fetch; a spec's own stub wraps this one).
    const boxStub = () => {
      const w = window as any
      if (w.__boxStub) return
      w.__boxStub = true
      const orig = window.fetch.bind(window)
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
        const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
        if (method === 'GET' && /^\/api\/agents\/[^/]+\/box$/.test(new URL(url, location.href).pathname)) return Promise.resolve(new Response(JSON.stringify({ state: 'running', provider: 'fake', label: 'Fake' }), { status: 200, headers: { 'content-type': 'application/json' } }))
        return orig(input, init)
      }
    }
    await page.evaluate(boxStub)
    await page.addInitScript(boxStub)
    const addInitScript = page.addInitScript
    rawAddInitScript.set(page, addInitScript)
    page.addInitScript = (async (script: unknown, arg?: unknown) => {
      if (typeof script !== 'function') return addInitScript.call(page, script as never, arg)
      return addInitScript.call(page, { content: `(() => { try { if (localStorage.getItem('__e2e_test') !== ${JSON.stringify(testId)}) return } catch { return } (${script.toString()})(${JSON.stringify(arg)}) })()` })
    }) as typeof page.addInitScript
    // Reads the --bg token (macOS vibrancy leaves .main itself transparent). Polled: the first test in a worker can read the page before the seeded theme's tokens are applied (light project failed on 'dark').
    await expect.poll(() => page.evaluate(() => { const probe = document.createElement('div'); probe.style.background = 'var(--bg)'; document.body.appendChild(probe); const m = getComputedStyle(probe).backgroundColor.match(/\d+/g); probe.remove(); if (!m) return 'unknown'; const [r, g, b] = m.map(Number); return (r! + g! + b!) / 3 > 128 ? 'light' : 'dark' }), { message: 'the seeded theme is applied' }).toBe(theme === 'light' ? 'light' : 'dark') // Midnight is a dark base
    const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
    const modes = new Map<string, { planMode: boolean; skipPermissions: boolean; autoMode: boolean }>()
    for (const b of await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; planMode?: boolean; skipPermissions?: boolean; autoMode?: boolean }[]) modes.set(b.id, { planMode: !!b.planMode, skipPermissions: !!b.skipPermissions, autoMode: !!b.autoMode })
    await use(page)
    page.addInitScript = addInitScript
    // Composer mode (Auto / Plan / Skip / Normal) is per Bot on the server and every spec shares the seeded Bots: fix-design-qa left Bot 01 in Normal, and fix-qa-1026 then found no "Auto" label. Put back what this test changed.
    try {
      const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; planMode?: boolean; skipPermissions?: boolean; autoMode?: boolean }[]
      for (const b of bots) {
        const was = modes.get(b.id)
        if (was && (!!b.planMode !== was.planMode || !!b.skipPermissions !== was.skipPermissions || !!b.autoMode !== was.autoMode)) await fetch(`${env.url}/api/agents/${b.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify(was) })
      }
    } catch { /* the server may be gone when a spec killed it on purpose */ }
    stubs.delete(page)
    await page.unrouteAll({ behavior: 'ignoreErrors' }) // the page is shared by the worker: a spec's route stubs must not slow or break the next spec
    page.off('console', onConsole)
    page.off('pageerror', onErr)
    expect(errors, `renderer console errors in ${testInfo.title}`).toEqual([])
  },
  boot: async ({ page }, use) => { await use(async () => { await page.reload(); await page.locator('.rail').waitFor() }) },
})
export { expect }

/**
 * Call in a spec file that creates Bots (UI or API): every Bot made while its tests ran is deleted afterwards, because the seeded roster is shared by the whole worker
 * and a leaked 'Inbox Pilot' broke name matches in later specs (feat-keyboard-nav) while a leaked reply broke first-Bot clicks (wt-mem-eventlines).
 */
export function deleteBotsItCreates(): void {
  let before = new Set<string>()
  const h = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
  const list = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/agents`, { headers: h(env) })).json() as { id: string }[]).map((b) => b.id)
  test.beforeAll(async ({ env }) => { before = new Set(await list(env)) })
  test.afterAll(async ({ env }) => { for (const id of await list(env)) if (!before.has(id)) await fetch(`${env.url}/api/agents/${id}`, { method: 'DELETE', headers: h(env) }).catch(() => {}) })
}

export type Box = { x: number; y: number; width: number; height: number }
/** True when `inner` lies fully inside `outer` (1px tolerance for borders and rounding). */
export const inside = (inner: Box, outer: Box, tol = 1) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol && inner.x + inner.width <= outer.x + outer.width + tol && inner.y + inner.height <= outer.y + outer.height + tol
export const viewport = (page: Page): Promise<Box> => page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }))
export async function boxOf(l: ReturnType<Page['locator']>): Promise<Box> {
  const b = await l.boundingBox()
  if (!b) throw new Error('element has no box')
  return b
}
/** Polls until `inner` is fully inside `outer` (scrolling may still be settling right after a key press). */
export const expectInside = (inner: ReturnType<Page['locator']>, outer: ReturnType<Page['locator']> | Page, msg: string) =>
  expect.poll(async () => {
    const o = 'viewportSize' in outer ? await viewport(outer) : await boxOf(outer)
    return inside(await boxOf(inner), o)
  }, { message: msg }).toBe(true)

type StubReply = { status?: number; json: unknown } | undefined
type StubHandler = (req: { method: string; path: string; body: any }) => Promise<StubReply> | StubReply
/** The page's own addInitScript, before the fixture scopes it to one test (stubApi wires once per page and gates itself on a localStorage flag). */
const rawAddInitScript = new WeakMap<Page, Page['addInitScript']>()
const stubs = new WeakMap<Page, { pattern: RegExp; handler: StubHandler }[]>()
const wired = new WeakSet<Page>()

/**
 * Stub renderer fetches to the server. page.route fulfils cross-origin fetches as opaque (status 0, ok false) in this Electron,
 * so the app's api() throws on a stubbed body. This wraps window.fetch instead: `handler` runs in Node and returns a reply,
 * or undefined to let the request through. Call before boot(); the page fixture clears stubs after each test.
 */
export async function stubApi(page: Page, pattern: RegExp, handler: StubHandler): Promise<void> {
  stubs.set(page, [...(stubs.get(page) ?? []), { pattern, handler }])
  if (!wired.has(page)) {
    wired.add(page)
    await page.exposeFunction('__stubApi', async (method: string, path: string, body: string | null) => {
      const s = stubs.get(page)?.find((x) => x.pattern.test(path))
      return (await s?.handler({ method, path, body: body ? JSON.parse(body) : undefined })) ?? null
    })
    await (rawAddInitScript.get(page) ?? page.addInitScript).call(page, () => {
      const real = window.fetch.bind(window)
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => { // the flag lives in localStorage, which the page fixture clears per test
        let on = false
        try { on = !!localStorage.getItem('__stubApi') } catch { /* */ }
        if (!on) return real(input, init)
        const u = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
        const reply = await (window as any).__stubApi((init?.method ?? 'GET').toUpperCase(), u.pathname, typeof init?.body === 'string' ? init.body : null)
        return reply ? new Response(JSON.stringify(reply.json), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } }) : real(input, init)
      }
    })
  }
  await page.evaluate(() => localStorage.setItem('__stubApi', '1'))
}

/** Resize the main window. BrowserWindow.getAllWindows()[0] is sometimes the Quick panel (see mainWindow.ts), so ask Playwright for the page's own window. */
export const setMainSize = async (app: ElectronApplication, page: Page, w: number, h: number): Promise<void> => {
  const win = await app.browserWindow(page)
  await win.evaluate((b, [cw, ch]) => b.setContentSize(cw!, ch!), [w, h])
}

export { SHOWN_CHAT, shownChat } from './shownChat'

/** Open a Bot's chat from the ⌘N box and wait for that Bot's own composer. A Main chat is already open after boot (#828), so "a composer is visible" proves nothing: text typed before the swap lands in the old chat. */
export async function openBotChat(page: Page, name: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  // The Bot's own row (not its "Main chat" row, a thread, or "Ask Boathouse: ..."): a Bot made over the API reaches the box a beat later and the list re-sorts meanwhile, so click the row instead of trusting Enter on whatever is first.
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const row = page.locator('.palette').getByRole('option').filter({ hasText: new RegExp(`^[\\sz]*${esc}(?![0-9])`) }).filter({ hasNotText: /Main chat|^Ask / }).first()
  if (await row.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await row.click()
  else await page.keyboard.press('Enter') // the Bot is already open as a tab: the box then lists it under another label, and its first row is the one to take
  // At 900px a Stage the Bot already had open (a coding tab, a page) takes the window: the Bot pill brings the chat back (showChat is a no-op wide). Retried as a unit: the layout settles a beat after the click.
  await expect(async () => { await showChat(page); await expect(page.locator(`.composer textarea[placeholder^="Message ${name.length > 36 ? name.slice(0, 35).trimEnd() : name}"]`)).toBeVisible({ timeout: 2000 }) }).toPass({ timeout: 15_000 })
}
