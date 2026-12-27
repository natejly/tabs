import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// One event, one notification: every notifying event type is raised against a real throwaway server (fake provider) and counted twice over:
// toast DOM nodes ever created in the page (a MutationObserver, so a toast that replaced itself or popped twice still counts) and native Notification.show calls in the main process.
// Run unfocused or looking at another Bot, and across an SSE reconnect of both streams (the renderer's and the main process's).
type Env = { url: string; token: string; throwaway: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let scriptBefore = ''
test.beforeEach(({ env }) => { scriptBefore = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => {
  writeFileSync(env.fakeScript, scriptBefore)
  await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
})

/** Owner at the window or away from it, for the renderer and the main process alike. */
async function present(page: Page, env: Env, here: boolean): Promise<void> {
  await page.evaluate((f) => { (Document.prototype as unknown as { hasFocus(): boolean }).hasFocus = () => f }, here)
  await env.app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; (w as unknown as { isFocused(): boolean }).isFocused = () => f }, here)
}
/** Every native banner shown from now on, closed or not: a replaced banner was still a ping. */
const captureBanners = (env: Env) => env.app.evaluate(({ Notification }) => {
  const g = globalThis as unknown as { __shows?: string[] }
  if (g.__shows) { g.__shows.length = 0; return }
  g.__shows = []
  Notification.prototype.show = function (this: { body: string }) { g.__shows!.push(this.body) }
})
const banners = (env: Env) => env.app.evaluate(() => [...((globalThis as unknown as { __shows?: string[] }).__shows ?? [])])
/** Every toast node the page creates from now on, by its text when it settled. */
const trackToasts = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __toasts?: Map<Element, string>; __old?: WeakSet<Element> }
  w.__old ??= new WeakSet()
  for (const el of document.querySelectorAll('[data-sileo-toast]')) w.__old.add(el) // toasts already up are not new ones
  if (w.__toasts) { w.__toasts.clear(); return }
  const seen = (w.__toasts = new Map<Element, string>())
  const scan = () => { for (const el of document.querySelectorAll('[data-sileo-toast]')) if (!w.__old!.has(el)) seen.set(el, (el.textContent ?? '').trim()) }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true, characterData: true })
})
const toastsSeen = (page: Page, re: RegExp) => page.evaluate((src) => [...((window as unknown as { __toasts: Map<Element, string> }).__toasts?.values() ?? [])].filter((t) => new RegExp(src).test(t)).length, re.source)
const allToasts = (page: Page) => page.evaluate(() => [...((window as unknown as { __toasts: Map<Element, string> }).__toasts?.values() ?? [])])
/** Both event streams reconnect now: the renderer's (an `online` event replaces even an open stream) and the main process's (a wake from sleep). */
async function reconnect(page: Page, env: Env): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await env.app.evaluate(({ powerMonitor }) => { (powerMonitor as unknown as { emit(e: string): boolean }).emit('resume') })
  await page.waitForTimeout(2500)
}
const send = async (page: Page, text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
const botId = async (env: Env, name: string): Promise<string> => ((await call(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === name)!.id
/** A message sent from outside the window: the owner is looking at some other Bot. */
const sendTo = async (env: Env, name: string, text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: await botId(env, name), messageId: crypto.randomUUID(), text })
const setScript = (env: Env, extra: Record<string, unknown>) => writeFileSync(env.fakeScript, JSON.stringify({ ...extra, ...JSON.parse(scriptBefore) }, null, 2))

test('a Bot reply while away or in another Bot is no toast and no banner, before and after a reconnect', async ({ page, env }) => {
  await captureBanners(env); await trackToasts(page)
  await openBotChat(page, 'Bot 09')
  await present(page, env, false)
  await send(page, 'plain reply one')
  await expect(page.getByText('plain reply one').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(2500)
  await reconnect(page, env)
  await present(page, env, true)
  await send(page, 'plain reply two')
  await openBotChat(page, 'Bot 10') // away to another Bot while the reply streams
  await page.waitForTimeout(3000)
  await reconnect(page, env)
  expect.soft(await allToasts(page), 'toasts').toEqual([])
  expect.soft(await banners(env), 'banners').toEqual([])
})

test('a failed turn is one line in its chat, however often the stream reconnects, with no toast in view or out of view', async ({ page, env }) => {
  setScript(env, { 'dup-fail': { match: 'dup fail now', tool: 'calendar_list', input: {}, failWith: 'The scripted provider said no' } })
  await captureBanners(env); await trackToasts(page)
  await present(page, env, true)
  await openBotChat(page, 'Bot 11')
  await send(page, 'dup fail now')
  const line = page.locator(`${SHOWN_CHAT} .error-entry`, { hasText: 'Something went wrong' })
  await expect(line).toHaveCount(1, { timeout: 30_000 })
  await reconnect(page, env); await reconnect(page, env)
  await expect.soft(line, 'lines for one failed turn').toHaveCount(1)
  expect.soft(await toastsSeen(page, /Something went wrong/), 'error toasts for a failure the chat shows').toBe(0)
  expect.soft((await banners(env)).length, 'banners for one failed turn (not an owner-needed error)').toBe(0)
  // the same failure in a Bot the owner is not looking at: nothing in the corner
  await trackToasts(page)
  await openBotChat(page, 'Bot 12')
  await sendTo(env, 'Bot 11', 'dup fail now')
  await page.waitForTimeout(4000)
  expect.soft(await toastsSeen(page, /Something went wrong/), 'error toasts for a Bot out of view').toBe(0)
})

test('an approval card is one banner when away or in another Bot, one more never after a reconnect, and never a toast', async ({ page, env }) => {
  const settings = await call(env, 'GET', '/api/settings')
  try {
    setScript(env, { 'dup-ap': { match: 'dup approve write', tool: 'box_write_file', input: { path: 'dup.txt', content: 'hi' } } })
    await call(env, 'PUT', '/api/settings', { ...settings, autonomyOverride: true, assistant: { ...settings.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(settings.approvalModes).map((k) => [k, 'needs-approval'])) })
    await captureBanners(env); await trackToasts(page)
    await openBotChat(page, 'Bot 13')
    await present(page, env, false)
    await send(page, 'dup approve write')
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => (await banners(env)).length, { timeout: 15_000 }).toBeGreaterThan(0)
    await reconnect(page, env); await reconnect(page, env)
    expect.soft(await banners(env), 'banners for one approval (away, two reconnects)').toHaveLength(1)
    expect.soft(await allToasts(page), 'toasts for one approval').toEqual([])
    // looking at another Bot, window focused: still one banner for the next approval
    await call(env, 'POST', '/api/approvals/deny-all'); await captureBanners(env)
    await present(page, env, true)
    await openBotChat(page, 'Bot 14')
    await sendTo(env, 'Bot 13', 'dup approve write')
    await expect.poll(async () => (await banners(env)).length, { timeout: 20_000 }).toBeGreaterThan(0)
    await reconnect(page, env)
    expect.soft(await banners(env), 'banners for one approval (another Bot in front)').toHaveLength(1)
    expect.soft(await allToasts(page), 'toasts for one approval, another Bot in front').toEqual([])
  } finally {
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => {})
    await call(env, 'PUT', '/api/settings', settings).catch(() => {})
  }
})

// ---- coding sessions: approval and finish, from a Bot's `code` tool (copied from feat-code-notify-keys)
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'dup-nk-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const sessions = (env: Env): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
const byTitle = async (env: Env, t: string) => (await sessions(env)).find((s) => s.title === t)
const steer = async (env: Env, id: string, text: string) => {
  const s = await call(env, 'GET', `/api/claude-code/sessions/${id}`)
  return s.live ? call(env, 'POST', `/api/claude-code/sessions/${id}/steer`, { text, priority: 'now' }) : call(env, 'POST', `/api/claude-code/sessions/${id}/resume`, { prompt: text })
}
const approveAll = async (env: Env) => { for (const p of await call(env, 'GET', '/api/approvals')) await call(env, 'POST', `/api/approvals/${p.approvalId}/resolve`, { resolution: 'allow-once', actionHash: p.actionHash ?? '' }).catch(() => undefined) }

test('a coding session needing approval and finishing is one banner each, no toast, across a reconnect', async ({ page, env }) => {
  test.setTimeout(180_000)
  const title = 'dupcode'
  const repo = mkRepo(title)
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  const started = await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: repo, workspace: 'current', prompt: 'start', botId: env.throwaway })
  await expect.poll(async () => (await sessions(env)).length, { timeout: 30_000 }).toBeGreaterThan(0)
  const s = (await sessions(env)).find((x) => x.id === started.id)
  await openSessionTab(page, s.id)
  await present(page, env, false)
  await captureBanners(env); await trackToasts(page)
  await steer(env, s.id, 'this needs approval')
  await expect.poll(async () => (await banners(env)).some((t) => t.includes('approval')), { timeout: 30_000 }).toBe(true)
  await page.waitForTimeout(3000) // the coding note follows the approval's own entry by 1.5 s
  await reconnect(page, env)
  const asks = (await banners(env)).filter((t) => /approv/i.test(t))
  expect.soft(asks, 'banners for one coding approval').toHaveLength(1)
  await approveAll(env)
  await captureBanners(env)
  await steer(env, s.id, 'just finish').catch(() => undefined)
  await expect.poll(async () => (await banners(env)).some((t) => t.startsWith('Finished')), { timeout: 40_000 }).toBe(true)
  await page.waitForTimeout(3000)
  await reconnect(page, env)
  expect.soft((await banners(env)).filter((t) => t.startsWith('Finished')), 'banners for one finish').toHaveLength(1)
  expect.soft(await allToasts(page), 'toasts for a coding session').toEqual([])
  await present(page, env, true)
  await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
  for (const x of await sessions(env)) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

/** A Bot starts a coding session (the `code` tool, the fake model) with `prompt`; the owner is away. Returns once the session exists. */
async function botStarts(page: Page, env: Env, title: string, prompt: string) {
  await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), loop: { ...(await call(env, 'GET', '/api/settings')).loop, toolSearch: 'off' } }) // the fake model calls `code` straight away
  const repo = mkRepo(title)
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  setScript(env, { [`dup-${title}`]: { match: `zz-${title}`, tool: 'code', input: { action: 'start', repo: title, prompt, title, worktree: 'none' } } })
  await showChat(page); await openBotChat(page, 'Throwaway'); await showChat(page)
  await present(page, env, false)
  await send(page, `zz-${title}`)
  // the first approval is for starting the session: approve it from the API (an approval banner for it is expected and is not what is counted)
  await expect.poll(async () => { await approveAll(env); return !!(await byTitle(env, title)) }, { timeout: 40_000 }).toBe(true)
}
const cleanupCoding = async (page: Page, env: Env, settings: any) => {
  await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
  for (const x of await sessions(env)) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
  await call(env, 'PUT', '/api/settings', settings).catch(() => undefined)
  await present(page, env, true)
}

test('a Bot-started coding session asking for approval is one ping: the approval card and the coding note are one ask, across a reconnect', async ({ page, env }) => {
  test.setTimeout(180_000)
  const settings = await call(env, 'GET', '/api/settings')
  try {
    await botStarts(page, env, 'dupbotask', 'start')
    const s = await byTitle(env, 'dupbotask')
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
    await captureBanners(env); await trackToasts(page)
    await steer(env, s.id, 'this needs approval')
    await expect.poll(async () => (await banners(env)).some((t) => t.startsWith('Needs your approval')), { timeout: 40_000 }).toBe(true)
    await page.waitForTimeout(3500) // the coding note follows the approval's own entry by 1.5 s
    await reconnect(page, env)
    const log = await banners(env)
    expect.soft(log, 'banners for one coding approval').toHaveLength(1)
    expect.soft(log[0], 'the one banner is the coding note (it opens the session)').toBe('Needs your approval: dupbotask')
    expect.soft(await allToasts(page), 'toasts for a coding approval').toEqual([])
    // Settings -> Coding -> Off sends no coding note: the card's own banner still shows (after its short wait), once. An approval is never lost.
    await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined)
    await call(env, 'PUT', '/api/settings', { plugins: { 'claude-code': { notify: 'off' } } })
    await captureBanners(env)
    await steer(env, s.id, 'this needs approval')
    await expect.poll(async () => (await banners(env)).length, { timeout: 40_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(3500)
    await reconnect(page, env)
    expect.soft(await banners(env), 'banners for one approval with coding notes off').toHaveLength(1)
    expect.soft((await banners(env))[0], 'it is the card\'s own').not.toMatch(/^Needs your approval/)
  } finally {
    await call(env, 'PUT', '/api/settings', { plugins: { 'claude-code': { notify: 'all' } } }).catch(() => undefined)
    await cleanupCoding(page, env, settings)
  }
})
