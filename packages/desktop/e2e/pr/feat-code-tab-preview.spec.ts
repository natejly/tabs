import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// The tab's git header asks for /git, which the fake engine's sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // 409: the tab's checkpoints list for a session in the checkout itself (not a task worktree)

// A Claude Code session (real server, fake SDK) drives Boathouse's browser through its own MCP server: the call asks the owner on a card in the Bot's chat, then the page opens as a tab the owner can see.
// 127.0.0.1 fixture only (the e2e server allows loopback for the browser tool); the fake engine runs the same permission check and MCP calls the real one would.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-tab-preview'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-ctp-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>&lt;b&gt;Bold&lt;/b&gt; Session page</title><body style="font:20px sans-serif"><h1>Opened by the coding session</h1><a href="/next">More</a>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('the coding tab shows one dev-server chip and a pages chip that fronts the session\'s page; page titles stay text', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png` })
  const repo = mkRepo('ctp-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  // Its own Bot: the chat keeps the session's 127.0.0.1 links for the rest of the worker, and a later spec on the shared Throwaway must not draw them (their favicon request fails it).
  const botName = 'Pv' + Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6)
  const bot = await call(env, 'POST', '/api/agents', { name: botName })
  await call(env, 'PATCH', `/api/agents/${bot.id}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-ctp', tool: 'code', input: { action: 'start', repo: 'ctp-repo', prompt: 'Look at the page', title: 'Preview check', worktree: 'none' } } }))
  await page.reload()
  await page.locator('.rail').getByRole('button', { name: botName, exact: true }).click()
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill('zz-ctp'); await box.press('Enter')
  const approveChat = async () => { const b = page.locator('.approval.pending').getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Preview check') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'Preview check')
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.getByTestId('ct-pages')).toHaveCount(0) // nothing opened yet
  const msg = tab.getByLabel('Message to the session')
  await msg.fill(`browse http://127.0.0.1:${port}/`)
  await msg.press('ControlOrMeta+Enter')
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 30_000 })
  await ask.getByRole('button', { name: /^Approve/ }).click()
  // The fake engine's reply names the address (read_page prints it): one chip, however often it is mentioned.
  await expect(tab.locator('.preview-card')).toHaveCount(1, { timeout: 60_000 })
  await expect(tab.locator('.preview-card')).toContainText(`127.0.0.1:${port}`)
  // The header: one page, its title as plain text, never markup.
  const chip = tab.getByTestId('ct-pages')
  await expect(chip).toHaveText('1 page', { timeout: 30_000 })
  expect(await chip.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(0)
  expect(await tab.locator('.ct-row').first().evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(48) // the row did not wrap
  await chip.click()
  const item = page.getByRole('menuitem').filter({ hasText: 'Session page' })
  await expect(item).toContainText('<b>Bold</b>')
  await expect(page.locator('[role="menu"] b')).toHaveCount(0)
  await shot('pages-menu')
  await item.click()
  await expect(page.getByRole('tab', { name: /Session page/ })).toHaveAttribute('aria-selected', 'true') // picking it fronted that tab
  // Open preview opens the owner's Preview tab for this address.
  await page.getByRole('tab', { name: 'Preview check', exact: true }).click() // the page fronted its own tab: back to the session
  await tab.locator('.preview-card').scrollIntoViewIfNeeded()
  await expect(tab.locator('.preview-card')).toBeVisible()
  await shot('dev-server-chip')
  await tab.locator('.preview-card').getByRole('button', { name: 'Open preview' }).click()
  await expect(page.getByRole('tab', { name: `127.0.0.1:${port}`, exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 })
  // Only the owner's answer carries the list.
  expect((await call(env, 'GET', `/api/claude-code/sessions/${s.id}?pages=1`)).pages.length).toBe(1)
  expect((await call(env, 'GET', `/api/claude-code/sessions/${s.id}`)).pages).toBeUndefined() // only a read that asks gets the browser lookup
  expect((await sessions()).some((x) => x.pages)).toBe(false)
  // Two pages with one title (a page picks its own title): two rows, no duplicate-key error (the fixture fails the test on a console error), each row fronts its tab.
  await page.route(`**/api/claude-code/sessions/${s.id}?pages=1`, async (route) => {
    const j = await (await route.fetch()).json()
    if (j.pages?.length === 1) j.pages = [...j.pages, { ...j.pages[0] }]
    await route.fulfill({ json: j })
  })
  await page.getByRole('tab', { name: 'Preview check', exact: true }).click()
  await expect(tab.getByTestId('ct-pages')).toHaveText('2 pages', { timeout: 30_000 })
  await tab.getByTestId('ct-pages').click()
  const rows = page.getByRole('menuitem').filter({ hasText: 'Session page' })
  await expect(rows).toHaveCount(2)
  await rows.nth(1).click()
  await expect(page.getByRole('tab', { name: /Session page/ })).toHaveAttribute('aria-selected', 'true')
  await page.unroute(`**/api/claude-code/sessions/${s.id}?pages=1`)
  // Leave nothing behind for the next spec in this worker: the session stopped, the Bot's page and the owner's Preview closed.
  await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`, {})
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${s.id}`)).live, { timeout: 20_000 }).toBe(false)
  for (const name of [`Close tab 127.0.0.1:${port}`, 'Close tab <b>Bold</b> Session page']) {
    const x = page.getByRole('button', { name, exact: true })
    if (await x.count()) {
      await x.click()
      const stop = page.getByRole('button', { name: 'Stop and close' }) // the Bot still shows as working in this page: closing asks first
      if (await stop.isVisible({ timeout: 1000 }).catch(() => false)) await stop.click()
    }
  }
  await expect(page.getByRole('tab', { name: /127\.0\.0\.1|Session page/ })).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1')).length), { timeout: 15_000 }).toBe(0)
})
