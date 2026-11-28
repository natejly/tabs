import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openBotChat, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// Real server, fake engine. The notification channel, the setting, the toast, the main-process banner path and the tab's keys are the production ones.
// Two things are pinned so the run does not depend on whether the window really has focus (BOATHOUSE_NO_FOCUS shows it inactive): `document.hasFocus` and the window's `isFocused`.
// The native banner is captured at `Notification.prototype.show` in the main process: nothing reaches Notification Center.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-code-notify-keys'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-nk-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
type Env = { url: string; token: string; throwaway: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const sessions = (env: Env): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
const byTitle = async (env: Env, t: string) => (await sessions(env)).find((s) => s.title === t)

/** Owner at the window or away from it, for the renderer and the main process alike. */
async function present(page: Page, env: Env, here: boolean): Promise<void> {
  await page.evaluate((f) => { (Document.prototype as unknown as { hasFocus(): boolean }).hasFocus = () => f }, here)
  await env.app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; (w as unknown as { isFocused(): boolean }).isFocused = () => f }, here)
}
const captureBanners = (env: Env) => env.app.evaluate(({ Notification }) => {
  const g = globalThis as unknown as { __notes?: { body: string; closed: boolean; n: { emit(e: string): void } }[] }
  if (g.__notes) { g.__notes.length = 0; return }
  g.__notes = []
  Notification.prototype.show = function (this: { body: string; emit(e: string): void }) { g.__notes!.push({ body: this.body, closed: false, n: this }) }
  Notification.prototype.close = function (this: unknown) { for (const x of g.__notes!) if (x.n === this) x.closed = true }
})
const banners = (env: Env) => env.app.evaluate(() => ((globalThis as unknown as { __notes?: { body: string; closed: boolean }[] }).__notes ?? []).filter((x) => !x.closed).map((x) => x.body))
const clickBanner = (env: Env, text: string) => env.app.evaluate((_, t) => { const x = (globalThis as unknown as { __notes: { body: string; closed: boolean; n: { emit(e: string): void } }[] }).__notes.find((n) => !n.closed && n.body === t); if (!x) throw new Error(`no banner: ${t}`); x.n.emit('click') }, text)
const toasts = (page: Page) => page.locator('[data-sileo-toast]')

async function startTwo(page: Page, env: Env, tag: string): Promise<{ a: any; b: any }> {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(`${tag}-a`) })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(`${tag}-b`) })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(`${tag}-c`) })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  const start = (repo: string, title: string) => ({ match: `zz-${title}`, tool: 'code', input: { action: 'start', repo, prompt: `Do ${title}`, title, worktree: 'none' } })
  writeFileSync(env.fakeScript, JSON.stringify({ a: start(`${tag}-a`, `${tag}alpha`), b: start(`${tag}-b`, `${tag}bravo`), c: start(`${tag}-c`, `${tag}charlie`) }))
  await showChat(page) // the previous test may leave the Stage over the chat at 900px, which hides the composer openBotChat waits for
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  const approveChat = async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  for (const t of ['alpha', 'bravo']) {
    await showChat(page)
    await box.fill(`zz-${tag}${t}`); await box.press('Enter')
    await expect.poll(async () => { await approveChat(); return !!(await byTitle(env, `${tag}${t}`)) }, { timeout: 40_000 }).toBe(true)
  }
  const a = await byTitle(env, `${tag}alpha`), b = await byTitle(env, `${tag}bravo`)
  await openSessionTab(page, a.id); await openSessionTab(page, b.id) // no tab opens by itself now (#1149): bravo ends in front
  return { a, b }
}
async function startOne(page: Page, env: Env, name: string): Promise<any> {
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill(`zz-${name}`); await box.press('Enter')
  await expect.poll(async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }); return !!(await byTitle(env, name)) }, { timeout: 40_000 }).toBe(true)
  return byTitle(env, name)
}
const steer = async (env: Env, id: string, text: string) => { // a finished session is resumed with the text, a live one steered
  const s = await call(env, 'GET', `/api/claude-code/sessions/${id}`)
  return s.live ? call(env, 'POST', `/api/claude-code/sessions/${id}/steer`, { text, priority: 'now' }) : call(env, 'POST', `/api/claude-code/sessions/${id}/resume`, { prompt: text })
}
const approveAll = async (env: Env) => { for (const p of await call(env, 'GET', '/api/approvals')) await call(env, 'POST', `/api/approvals/${p.approvalId}/resolve`, { resolution: 'allow-once', actionHash: p.actionHash ?? '' }).catch(() => undefined) } // approving, unlike denying, lets the session ask again
const stopAll = async (env: Env) => { await call(env, 'POST', '/api/approvals/deny-all').catch(() => undefined); for (const x of await sessions(env)) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined) }
const frontTitle = (page: Page) => page.getByTestId('code-session').locator('.ct-title')

test('notifications: a toast in the app, a banner when away, one banner per approval, click opens the tab, nothing while viewing, the setting gates', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const tag = 'n1'
  const { a, b } = await startTwo(page, env, tag)
  await captureBanners(env)
  await expect(frontTitle(page)).toHaveText(`${tag}bravo`, { timeout: 20_000 })

  // In the app, looking at bravo: alpha finishing in the background raises a toast; Open brings alpha's tab forward.
  await present(page, env, true)
  await steer(env, a.id, 'just finish')
  const done = toasts(page).filter({ hasText: new RegExp(`Finished\\s*${tag}alpha`) }) // the state word is the title, the session under it (codeToastParts)
  await expect(done).toBeVisible({ timeout: 30_000 })
  expect(await banners(env)).toEqual([]) // in the app: a toast, never a banner
  await shot('toast')
  await page.locator('[data-sileo-button]').filter({ hasText: 'Open' }).click()
  await expect(frontTitle(page)).toHaveText(`${tag}alpha`, { timeout: 15_000 })

  // Looking at alpha now: its next change says nothing, in the app or outside it. (A viewer of that very tab.)
  await steer(env, a.id, 'finish again')
  await expect.poll(async () => (await byTitle(env, `${tag}alpha`)).turns, { timeout: 30_000 }).toBeGreaterThan(1)
  await page.waitForTimeout(3500) // the server waits 1.5 s before saying anything
  await expect(toasts(page).filter({ hasText: `${tag}alpha` })).toHaveCount(0)
  expect(await banners(env)).toEqual([])

  // Away from the window: a banner, no toast. One banner for the approval (its own is replaced), and a click opens that session's tab.
  await present(page, env, false)
  await captureBanners(env)
  await steer(env, b.id, 'this needs approval')
  await expect.poll(() => banners(env), { timeout: 30_000 }).toContain(`Needs your approval: ${tag}bravo`)
  expect((await banners(env)).filter((t) => /approval/i.test(t))).toEqual([`Needs your approval: ${tag}bravo`])
  await expect(toasts(page).filter({ hasText: `${tag}bravo` })).toHaveCount(0)
  await clickBanner(env, `Needs your approval: ${tag}bravo`)
  await expect(frontTitle(page)).toHaveText(`${tag}bravo`, { timeout: 15_000 })
  await expect(page.getByTestId('code-session').locator('.approval.pending')).toBeVisible()

  // The setting: "needs me only" still tells of an ask; "off" holds even that back.
  const asked = (word: string) => expect.poll(async () => (await banners(env)).some((t) => t.includes(word)), { timeout: 30_000 })
  const pending = async () => (await sessions(env)).filter((x) => x.state === 'waiting').length
  await approveAll(env)
  await call(env, 'PUT', '/api/settings', { plugins: { 'claude-code': { notify: 'needs' } } })
  await captureBanners(env)
  await steer(env, a.id, 'this needs approval')
  await asked(`Needs your approval: ${tag}alpha`).toBe(true)
  await approveAll(env)
  await call(env, 'PUT', '/api/settings', { plugins: { 'claude-code': { notify: 'off' } } })
  await captureBanners(env)
  const c = await startOne(page, env, `${tag}charlie`)
  await approveAll(env)
  await steer(env, c.id, 'this needs approval')
  await expect.poll(pending, { timeout: 30_000 }).toBeGreaterThan(0) // the ask is really raised
  await page.waitForTimeout(3500)
  expect((await banners(env)).filter((t) => t.includes('Needs your approval'))).toEqual([])
  await call(env, 'PUT', '/api/settings', { plugins: { 'claude-code': { notify: 'all' } } })
  await present(page, env, true)
  await stopAll(env)
})

test('keys: focus the composer, next and previous session, diff, terminal, tool rows, the help list, stop; approving needs the focused card', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  const tag = 'k1'
  const { a, b } = await startTwo(page, env, tag)
  await present(page, env, true)
  const tab = page.getByTestId('code-session')
  await expect(frontTitle(page)).toHaveText(`${tag}bravo`, { timeout: 20_000 })
  const press = async (k: string) => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press(k) } // from nowhere: the front tab takes it
  const chord = async (k: string) => { await tab.getByLabel('Message to the session').focus(); await page.keyboard.press(k) } // from inside the tab (a view opened beside may hold the Stage's focus)
  if (await tab.getByRole('button', { name: 'Take over' }).count()) await tab.getByRole('button', { name: 'Take over' }).click() // the composer is the owner's only while they drive

  // `/` focuses the message box (from nowhere), never while typing in it.
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  await press('/')
  await expect(msg).toBeFocused()
  await page.keyboard.type('a/b')
  await expect(msg).toHaveValue('a/b')
  await msg.fill('')

  // Next and previous session tab (ⓘ the Stage also has ⌘[ and ⌘]).
  await press('ControlOrMeta+Alt+ArrowLeft')
  await expect(frontTitle(page)).toHaveText(`${tag}alpha`, { timeout: 10_000 })
  await press('ControlOrMeta+Alt+ArrowRight')
  await expect(frontTitle(page)).toHaveText(`${tag}bravo`, { timeout: 10_000 })

  // The tool-call toggle and the shortcuts sheet are gone: their chords do nothing, and /help lists the commands instead.
  await expect(tab.getByRole('button', { name: /^(Hide tool calls|Keyboard shortcuts)$/ })).toHaveCount(0)
  await chord('ControlOrMeta+Shift+KeyH')
  await chord('ControlOrMeta+Slash')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0)
  await shot('help')

  // An ask: pressing ⌘↵ from nowhere or from the message box does not approve; the card must be focused (⌘⇧A), then ⌘↵ approves.
  await steer(env, b.id, 'this needs approval')
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 30_000 })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('ControlOrMeta+Enter')
  await msg.focus()
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.waitForTimeout(1500)
  await expect(ask).toBeVisible()
  expect((await byTitle(env, `${tag}bravo`)).state).toBe('waiting')
  await chord('ControlOrMeta+Shift+KeyA')
  await expect(ask).toBeFocused()
  await shot('ask-focused')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(ask).toHaveCount(0, { timeout: 15_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake tool allowed', { timeout: 15_000 })

  // Stop the turn (#1172): the key stops the current turn, the session stays (/end ends it).
  await chord('ControlOrMeta+Shift+Period')
  await expect.poll(async () => (await byTitle(env, `${tag}bravo`)).state, { timeout: 15_000 }).not.toMatch(/^(running|waiting)$/)
  // Diff and Terminal open as views beside the transcript.
  await chord('ControlOrMeta+Shift+KeyJ') // Terminal is Dev mode only: the key does nothing outside it
  await page.waitForTimeout(500)
  await expect(page.getByRole('tab', { name: /^Terminal/ })).toHaveCount(0)
  await chord('ControlOrMeta+Shift+KeyD')
  await expect(page.getByTestId('code-view-diff')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('code-view-diff')).toBeVisible()
  await chord('ControlOrMeta+Shift+KeyO')
  await expect(page.getByTestId('code-view-files')).toBeVisible({ timeout: 10_000 })
  await shot('views')

  await stopAll(env)
})
