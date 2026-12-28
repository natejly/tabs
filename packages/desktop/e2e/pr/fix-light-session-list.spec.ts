import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// The coding session list is asked for every 2 s by a window that shows nothing of it, to open the tab of a session a Bot starts.
// It asks for the sessions that are not settled, and only while the window is on screen. The list is STUBBED (no engine).
type Row = Record<string, unknown> & { id: string; title: string }
type W = { __list: Row[]; __asked: string[]; __slow: number }

const row = (agentId: string, id: string, title: string, more: Record<string, unknown> = {}): Row => ({
  id, title, agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', origin: 'agent', engine: 'claude-code', state: 'running', phase: 'running', live: true, files: [], costUsd: 0, turns: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now(), startedAt: Date.now(), ...more,
})

async function open(page: Page, agentId: string): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as W
    w.__list = []; w.__asked = []; w.__slow = 0
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const get = (init?.method ?? 'GET').toUpperCase() === 'GET'
      if (get && u.pathname === '/api/claude-code/sessions') { w.__asked.push(u.search); const rows = w.__list; if (w.__slow) await new Promise((r) => setTimeout(r, w.__slow)); return json(rows) }
      if (get && u.pathname === '/api/settings') { const s = await (await orig(input, init)).json(); return json({ ...s, plugins: { ...s.plugins, 'claude-code': { ...s.plugins?.['claude-code'], proactivePanels: true } } }) }
      const one = /^\/api\/claude-code\/sessions\/([^/]+)(\/.*)?$/.exec(u.pathname), rec = one && w.__list.find((x) => x.id === one[1])
      if (rec) return json(!one[2] ? rec : /\/(ports)$/.test(one[2]) ? { ports: [] } : /\/(lineage)$/.test(one[2]) ? { items: [] } : /\/(checkpoints)$/.test(one[2]) ? { turns: [], latest: null, redo: null } : /\/(diff)$/.test(one[2]) ? { base: 'main', files: [] } : [])
      return orig(input, init)
    }
  })
  await page.reload()
  await page.locator(`.rail-bot[data-id="${agentId}"]`).click()
}
const list = (page: Page, rows: Row[]) => page.evaluate((r) => { (window as unknown as W).__list = r }, rows)
const asked = (page: Page) => page.evaluate(() => (window as unknown as W).__asked)
const onScreen = (env: { app: ElectronApplication }, on: boolean) => env.app.evaluate(({ BrowserWindow }, show) => {
  const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!
  if (show) win.showInactive(); else win.hide()
}, on)
/** The open tabs as "kind:ref", read from the Stage's own state: with Chat only the strip that draws them is not shown. */
const tabs = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('boathouse.stage') ?? '{"items":[]}') as { items: { kind: string; ref: string }[] }).items.map((i) => `${i.kind}:${i.ref}`))

test('a Bot\'s new session opens its tab and its changes, a hidden window asks for nothing, and what started meanwhile opens when it is back', async ({ page, env }) => {
  test.setTimeout(120_000)
  const bot = env.throwaway
  await open(page, bot)

  // On screen: about every 2 s, never with the settled ones.
  await expect.poll(async () => (await asked(page)).length, { timeout: 15_000 }).toBeGreaterThan(3)
  expect([...new Set(await asked(page))]).toEqual(['?light=1&settled=0'])

  // A session the Bot starts opens in the background with its toast; a finished turn with edits opens Diff beside it.
  const first = row(bot, 's-first', 'Port the parser')
  await list(page, [first])
  await expect.poll(() => tabs(page), { timeout: 10_000 }).toEqual(['code:s-first'])
  await expect(page.getByText('Started Port the parser')).toBeVisible()
  await page.waitForTimeout(2500) // one more look, which records the session before its turn ends
  await list(page, [{ ...first, turns: 1, files: ['src/parser.ts'], state: 'idle' }])
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(['code:s-first', 'codeview:diff:s-first'])

  try {
    await onScreen(env, false)
    await page.waitForTimeout(1000)
    const before = (await asked(page)).length
    await list(page, [{ ...first, turns: 1, files: ['src/parser.ts'], state: 'idle' }, row(bot, 's-over', 'Fix the footer', { live: false, state: 'stopped', phase: 'done', startedAt: Date.now() + 1000, turns: 1, files: ['src/footer.css'] }), row(bot, 's-new', 'Add a changelog', { startedAt: Date.now() + 1000 })])
    await page.waitForTimeout(8000)
    expect((await asked(page)).length - before, 'only the unread count (every 20 s, for the dock badge) may ask').toBeLessThanOrEqual(1)
    expect(await tabs(page)).toHaveLength(2)
  } finally { await onScreen(env, true) }

  await expect.poll(async () => (await tabs(page)).slice(2).sort(), { timeout: 5000 }).toEqual(['code:s-new', 'code:s-over', 'codeview:diff:s-over']) // what ended meanwhile brings its changes too
  const back = (await asked(page)).length
  await expect.poll(async () => (await asked(page)).length, { timeout: 10_000 }).toBeGreaterThan(back + 1)
})

test('a window that comes back through a notification for another Bot still opens what the first Bot started meanwhile', async ({ page, env }) => {
  test.setTimeout(120_000)
  const bot = env.throwaway
  await open(page, bot)
  const other = (await page.locator(`.rail-bot[data-id]:not([data-id="${bot}"])`).first().getAttribute('data-id'))!
  await expect.poll(async () => (await asked(page)).length, { timeout: 15_000 }).toBeGreaterThan(1)
  try {
    await onScreen(env, false)
    await page.waitForTimeout(1000)
    // Over by now, so only the time of the last look can bring it. A long list takes a moment to answer, and the Bot changes in it.
    await page.evaluate((r) => { const w = window as unknown as W; w.__list = r; w.__slow = 300 }, [row(bot, 's-away', 'Fix the footer', { live: false, state: 'stopped', phase: 'done' }), row(other, 's-other', 'Not open then', { live: false, state: 'stopped', phase: 'done' })])
    await page.waitForTimeout(3000)
    expect(await tabs(page)).toEqual([])
    await env.app.evaluate(({ BrowserWindow }, id) => { // main's navigate(): shown first, then the target
      const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!
      win.showInactive(); win.webContents.send('desktop:navigate', `chat:${id}`)
    }, other)
  } finally { await onScreen(env, true) }
  await expect(page.locator(`.rail-bot[data-id="${other}"]`)).toHaveAttribute('aria-current', /.+/)
  await expect.poll(() => tabs(page), { timeout: 10_000 }).toEqual(['code:s-away']) // the other Bot's was not open then: history, as ever
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  await page.waitForTimeout(3000)
  expect(await tabs(page)).toEqual(['code:s-away'])
})
