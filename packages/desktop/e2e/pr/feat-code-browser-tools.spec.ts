import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test, shownChat, SHOWN_CHAT } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// The tab's git header asks for /git, which the fake engine's sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // 409: the tab's checkpoints list for a session in the checkout itself (not a task worktree)

// A Claude Code session (real server, fake SDK) drives Boathouse's browser through its own MCP server: the call asks the owner on a card in the Bot's chat, then the page opens as a tab the owner can see.
// 127.0.0.1 fixture only (the e2e server allows loopback for the browser tool); the fake engine runs the same permission check and MCP calls the real one would.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-browser-tools'
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-bt-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Session page</title><body style="font:20px sans-serif"><h1>Opened by the coding session</h1><a href="/next">More</a>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('a coding session opens a page in its own browser tab: the owner approves on a card, then sees the page as a tab', async ({ page, env }, info) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png` })
  const repo = mkRepo('bt-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-bt', tool: 'code', input: { action: 'start', repo: 'bt-repo', prompt: 'Look at the page', title: 'Browse check', worktree: 'none' } } }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = shownChat(page).box
  await box.fill('zz-bt'); await box.press('Enter')
  const approveChat = async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Browse check') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'Browse check')
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')

  // The owner asks the session to look at a page; the fake engine does what the real one does: the permission check, then navigate over MCP.
  const msg = tab.getByLabel('Message to the session')
  await msg.fill(`browse http://127.0.0.1:${port}/`)
  await msg.press('ControlOrMeta+Enter')
  // One card, answered from the session tab itself (the chat card is folded into it): not a second one from the engine's own permission flow.
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 30_000 })
  await expect(ask).toContainText('127.0.0.1')
  await expect(tab.locator('.approval.pending')).toHaveCount(1) // the chat shows the same ask beside it (the session card is gone, #1149): one in the tab, one approval on the server
  expect((await call(env, 'GET', '/api/approvals')).length).toBe(1)
  await expect(tab.getByTestId('ct-needs')).toHaveCount(0) // the card is the ask; the banner only points at one answered in chat (#1174)
  await ask.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await shot('approval-card')
  await ask.getByRole('button', { name: /^Approve/ }).click()
  await expect(tab.getByTestId('ct-needs')).toHaveCount(0, { timeout: 15_000 })
  const said = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`)) // the window may show the chat or the tab: read the session's own transcript
  await expect.poll(said, { timeout: 60_000 }).toContain('Fake browse read:')
  expect(await said()).not.toContain('Fake browse failed')
  expect(await said()).toMatch(/Fake browse: tabId t\d+/) // navigate opened the session's own tab
  expect(await said()).toMatch(/Fake browse read: Session page http:\/\/127\.0\.0\.1:\d+\/ snapshotId: \S+ \[e1\] link/) // read_page returned the page's title and element list
  // The page is a tab of the Bot's own browser in the app, which the owner can see, watch and take over.
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1'))), { timeout: 20_000 }).toBe(true)
  await expect(page.locator('.bs-tab', { hasText: 'Session page' })).toBeVisible({ timeout: 20_000 }) // in the Stage strip
  await shot('session-page-open')
  // Session end keeps its last-used tab for the owner (it is the only one here).
  await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`, {})
  await expect.poll(async () => ((await call(env, 'GET', `/api/claude-code/sessions/${s.id}`)).state), { timeout: 20_000 }).not.toBe('running')
  expect(await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1')))).toBe(true)
  expect(s.id).toBeTruthy()
})
