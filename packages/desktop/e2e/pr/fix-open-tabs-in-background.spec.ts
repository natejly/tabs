import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openNewTab, openSessions, showChat } from '../stage'

// Tabs a Bot (or a Bot-started coding session) opens never take focus: the tab joins the strip with a "new" dot, the active tab stays, and the composer keeps the keyboard.
// An owner's explicit "New coding session" still focuses. Fake provider + fake SDK, local fixture page, temp git repo only.
const SHOTS = '/tmp/claude-1001/bg-tabs'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'bg-tabs-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', d, ...a]); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Lamps</title><body style="margin:24px;font:20px sans-serif"><h1>Add a lamp</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

deleteBotsItCreates()
const activeTab = (page: import('@playwright/test').Page) => page.locator('.top-rail .bs-tab.on').first().getAttribute('data-tab-id')
const composerFocused = (page: import('@playwright/test').Page) => page.evaluate(() => !!document.activeElement?.closest('.composer') && document.activeElement?.tagName === 'TEXTAREA')

test('a Bot opens a web tab: the active tab is unchanged, the composer keeps focus, the new tab is marked', async ({ page, env }) => {
  test.setTimeout(180_000)
  await call(env, 'PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  await call(env, 'POST', '/api/agents', { name: 'Web Bot' })
  const bot = (await call(env, 'GET', '/api/agents')).find((b: { name: string }) => b.name === 'Web Bot')
  await call(env, 'PATCH', `/api/agents/${bot.id}`, { plugins: [...new Set([...(bot.plugins ?? []), 'boathouse-browser'])] })
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'bg-web': { match: 'zz-bgweb', steps: [{ tool: 'tool_search', input: { query: 'select:boathouse_browser' } }, { tool: 'boathouse_browser', input: { action: 'tab_new', url: `http://127.0.0.1:${port}/` } }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, 'Web Bot')
  await openNewTab(page)
  await showChat(page)
  const was = await activeTab(page)
  expect(was).toBeTruthy()
  const box = page.locator(`${SHOWN_CHAT} .composer textarea:visible`)
  await box.fill('zz-bgweb'); await box.press('Enter')
  const web = page.locator('.top-rail .bs-tab[data-kind="botweb"]')
  const allow = async () => { for (const a of await call(env, 'GET', '/api/approvals')) await call(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }).catch(() => {}) }
  await expect.poll(async () => { await allow(); return web.count() }, { timeout: 60_000 }).toBe(1)
  await expect(web).toHaveAttribute('data-new', 'true')
  expect(await activeTab(page)).toBe(was)
  await expect(web).not.toHaveClass(/\bon\b/)
  await box.click() // a typing owner is not interrupted: type after the tab landed
  expect(await composerFocused(page)).toBe(true)
  await allow()
})

test('a Bot starts a coding session: its tab opens in the background; an owner New coding session focuses', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const known = mkRepo('known-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: known })
  writeFileSync(env.fakeScript, JSON.stringify({ known: { match: 'zz-known', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'known-repo', prompt: 'Add a farewell file', title: 'Add farewell', worktree: 'none' } }] } }))
  await call(env, 'POST', '/api/agents', { name: 'Coder Bot' })
  await openBotChat(page, 'Coder Bot')
  await openNewTab(page)
  await showChat(page)
  const was = await activeTab(page)
  expect(was).toBeTruthy()
  const box = page.locator(`${SHOWN_CHAT} .composer textarea:visible`)
  await box.fill('zz-known'); await box.press('Enter')
  const approve = async () => { const b = page.getByRole('button', { name: 'Approve', exact: true }).first(); if (await b.isVisible().catch(() => false)) await b.click() }
  const code = page.locator('.top-rail .bs-tab[data-kind="code"]')
  await expect.poll(async () => { await approve(); return code.count() }, { timeout: 60_000 }).toBe(1)
  await expect(code).toHaveAttribute('data-new', 'true')
  await expect(code).not.toHaveClass(/\bon\b/)
  expect(await activeTab(page)).toBe(was)
  await expect(page.getByText('Started Add farewell')).toBeVisible()
  await box.click()
  expect(await composerFocused(page)).toBe(true)
  await page.screenshot({ path: `${SHOTS}/strip-${size.width < 1000 ? 'small' : 'large'}-${theme}.png` })
  await page.locator('.top-rail').screenshot({ path: `${SHOTS}/strip-crop-${size.width < 1000 ? 'small' : 'large'}-${theme}.png` })

  // The owner's own New coding session is an explicit "show me": it takes focus.
  const panel = await openSessions(page)
  await expect(panel.first()).toBeVisible()
  await expect(page.locator('.top-rail .bs-tab.on[data-kind="pane"]')).toHaveCount(1)
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
