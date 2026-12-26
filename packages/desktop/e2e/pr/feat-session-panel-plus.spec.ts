import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

// A coding session's "+" (Browser, Side chat and the rest, one letter each), the same choices in an empty panel, F6 and Escape between the message box and the panel,
// and each session's panel coming back. Real server, fake engine; the dev server is a 127.0.0.1 fixture page.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Dev fixture</title><body style="background:#cfe;font:20px sans-serif"><h1>dev server</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-pp-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const shot = (page: Page, n: string, project: string) => page.screenshot({ path: shotPath('session-panel-plus', `${n}-${project}.png`) })
const shownTab = (page: Page, kind: string) => page.locator(`.stage-item[data-kind="${kind}"]:not(.kept)`)
const active = (page: Page) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { pane: a?.closest('.stage-item')?.getAttribute('data-kind') ?? null, label: a?.getAttribute('aria-label') ?? a?.tagName ?? '' } })

test('the panel "+": letters, Browser, Side chat, launcher, keys, and the panel coming back', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  const start = async (name: string, title: string) => (await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo(name), engine: 'claude-code', prompt: title, title, workspace: 'current' })).id as string
  const one = await start('pp-one', 'Panel one'), two = await start('pp-two', 'Panel two')
  await showChat(page)
  await openSessionTab(page, one)
  const tab = page.locator(`.stage-item[data-tab="code:${one}"]:not(.kept)`).getByTestId('code-session')
  const box = tab.getByLabel('Message to the session')
  await expect(box).toBeEnabled({ timeout: 30_000 })
  const plus = page.locator(`.stage-item[data-tab="code:${one}"]:not(.kept)`).getByTestId('ct-plus')
  const openDetails = async () => { if (!(await plus.isVisible())) await page.locator(`.stage-item[data-tab="code:${one}"]:not(.kept)`).getByTestId('ct-details-toggle').click(); await expect(plus).toBeVisible() }
  const menu = page.getByRole('menu', { name: 'Add to the panel' })

  // Typing a surface's letter in the message box only types it.
  await box.click(); await page.keyboard.type('bsfd')
  await expect(box).toHaveValue('bsfd')
  await expect(shownTab(page, 'codeview')).toHaveCount(0)
  await box.fill('')

  // The menu, from the keyboard: Browser and Side chat lead, each row with its letter.
  await openDetails()
  await plus.focus(); await page.keyboard.press('Enter')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem').nth(0)).toContainText('Browser')
  await expect(menu.getByRole('menuitem').nth(1)).toContainText('Side chat')
  await expect(menu.getByRole('menuitem', { name: /Browser/ }).locator('kbd')).toHaveText('B')
  await shot(page, '1-menu', info.project.name)

  // B with no dev server: a blank page beside the session, the keyboard in its address bar.
  await page.keyboard.press('b')
  await expect(menu).toHaveCount(0)
  await expect(shownTab(page, 'web')).toBeVisible()
  await expect(tab).toBeVisible()
  await expect.poll(async () => (await active(page)).pane).toBe('web')
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT')
  await page.keyboard.type('sdf') // typing, not surface letters
  await expect(shownTab(page, 'codeview')).toHaveCount(0)
  await shot(page, '2-blank-browser', info.project.name)

  // Escape (an emptied address bar) goes back to the message box; the panel stays.
  await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await expect(box).toBeFocused()
  await expect(shownTab(page, 'web')).toBeVisible()

  // F6 moves into the panel, Shift+F6 back. Once the page has the keyboard, the key is typed into the page itself and main forwards it, as from a real keyboard.
  await page.keyboard.press('F6')
  await expect.poll(async () => (await active(page)).pane).toBe('web')
  await env.app.evaluate(({ webContents }) => { const w = webContents.getAllWebContents().filter((x) => x.getType() === 'webview').at(-1)!; for (const type of ['keyDown', 'keyUp'] as const) w.sendInputEvent({ type, keyCode: 'F6', modifiers: ['shift'] }) })
  await expect(box).toBeFocused()

  // A running dev server: Browser opens on its address. The pointer opens the menu, a letter picks.
  await page.route('**/api/claude-code/sessions/*/ports', (r) => r.fulfill({ json: { ports: [{ port, pid: 1, process: 'node' }] } }))
  await openDetails(); await plus.click(); await expect(menu).toBeVisible()
  await page.keyboard.press('b')
  await expect(shownTab(page, 'web').getByTestId('omnibox')).toContainText(String(port), { timeout: 15_000 })
  await shot(page, '3-dev-server', info.project.name)

  // Side chat: the question, then the chat beside; the second time it goes there, with no question.
  await box.click()
  await openDetails(); await plus.click(); await page.keyboard.press('s')
  const ask = page.getByTestId('ct-side')
  await expect(ask).toBeVisible()
  await expect(ask.getByLabel('Question')).toBeFocused()
  await ask.getByLabel('Question').fill('Why?')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(shownTab(page, 'code')).toHaveCount(2, { timeout: 30_000 })
  const side = (await call(env, 'GET', '/api/claude-code/sessions?side=1') as { id: string; sideOf?: { sessionId: string } }[]).find((s) => s.sideOf?.sessionId === one)!
  const sidePane = page.locator(`.stage-item[data-tab="code:${side.id}"]:not(.kept)`)
  await expect(sidePane).toBeVisible()
  await box.click()
  await openDetails(); await plus.click(); await page.keyboard.press('s')
  await expect(sidePane).toHaveClass(/focused/) // it went there
  await expect(ask).toHaveCount(0)

  // An empty panel is the same list; F fills it with Files.
  await box.click()
  await page.keyboard.press(`${MOD}+Alt+Backslash`)
  const launcher = page.getByTestId('ct-launcher')
  await expect(launcher).toBeVisible()
  await expect(launcher).toBeFocused()
  for (const n of ['Browser', 'Side chat', 'Files', 'Diff', 'Terminal', 'Other tabs']) await expect(launcher.getByRole('button', { name: new RegExp(n) }).first()).toBeVisible()
  await shot(page, '4-launcher', info.project.name)
  await page.keyboard.press('ArrowDown'); await expect(launcher.getByTestId('ct-launch-browser')).toBeFocused()
  await page.keyboard.press('f')
  await expect(page.getByTestId('code-view-files')).toBeVisible({ timeout: 15_000 })
  await expect(launcher).toHaveCount(0)

  // Escape on the launcher removes it and returns to the message box.
  await page.locator('.stage-item[data-kind="codeview"]:not(.kept)').getByTestId('pane-close').click() // a full grid has no room for another empty pane
  await box.click()
  await page.keyboard.press(`${MOD}+Alt+Backslash`)
  await expect(launcher).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(launcher).toHaveCount(0)
  await expect(box).toBeFocused()

  // A second session takes the panel; going back to the first brings its own panel back.
  await openSessionTab(page, two)
  const second = page.locator(`.stage-item[data-tab="code:${two}"]:not(.kept)`)
  await expect(second).toBeVisible({ timeout: 20_000 })
  await second.getByLabel('Message to the session').click()
  if (!(await second.getByTestId('ct-plus').isVisible())) await second.getByTestId('ct-details-toggle').click()
  await second.getByTestId('ct-plus').click(); await page.keyboard.press('d')
  await expect(page.getByTestId('code-view-diff')).toBeVisible()
  await page.locator('.top-rail .bs-tab', { hasText: 'Panel one' }).first().locator('.bs-body').click()
  await expect(page.locator(`.stage-item[data-tab="code:${one}"]:not(.kept)`)).toBeVisible()
  await expect(sidePane).toBeVisible({ timeout: 10_000 }) // its side chat is beside it again
  await expect(page.getByTestId('code-view-diff')).toBeHidden()
  await shot(page, '5-back', info.project.name)
})
