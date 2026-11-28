import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

test.use({ keys: false }) // no provider keys anywhere

// The tab's git header asks for /git, which the fake engine's sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // 409: the tab's checkpoints list for a session in the checkout itself (not a task worktree)

// An "Other agents" (ACP) session (real server, scripted fake agent: fakeacp.mjs connects to the MCP server it was given in session/new, as an ACP agent does) drives Boathouse's browser: two cards, then the page opens as a tab the owner can see.
// 127.0.0.1 fixture only (the e2e server allows loopback for the browser tool); the fake engine runs the same permission check and MCP calls the real one would.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-browser-engines'
const FAKE = join(import.meta.dirname, '../../../server/src/plugins/acp-engine/fakeacp.mjs')
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'acp-bt-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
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

test('an ACP agent session opens a page in its own browser tab: the ACP card then the handler card in the session tab, then the page is a tab', async ({ page, env }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${n}.png` })
  const repo = mkRepo('bx-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false, codingEngine: 'acp' })
  await call(env, 'PUT', '/api/acp/agents', { agents: [{ id: 'fake-acp', command: `"${process.execPath}" "${FAKE}"`, name: 'Gemini (fake)', enabled: true }] })
  writeFileSync(env.fakeScript, JSON.stringify({ go: { match: 'zz-bx', tool: 'code', input: { action: 'start', repo: 'bx-repo', prompt: `BROWSE: http://127.0.0.1:${port}/`, title: 'ACP browse', worktree: 'none' } } }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.locator('.composer textarea')
  await box.fill('zz-bx'); await box.press('Enter')
  const approveChat = async () => { const b = page.locator('.approval.pending', { hasText: /coding session/ }).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  // The start card is the Bot's own; wait for the session, then its single browser card.
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'ACP browse') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'ACP browse')
  expect(s.engine).toBe('acp')
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  const ask = tab.locator('.approval.pending')
  // ACP gets two approvals on purpose (the agent's own permission card is never the early allow: the agent sets its own titles), one at a time.
  await expect(ask).toBeVisible({ timeout: 60_000 })
  await expect(ask).toContainText('boathouse_browser')
  await expect(tab.locator('.approval.pending')).toHaveCount(1) // the chat shows the same ask beside it (the session card is gone, #1149): one in the tab, one approval on the server
  await shot('acp-card')
  await ask.getByRole('button', { name: /^Approve/ }).click()
  await expect(ask).toContainText('127.0.0.1', { timeout: 30_000 }) // the handler's card for the page
  await expect(tab.locator('.approval.pending')).toHaveCount(1) // the chat shows the same ask beside it (the session card is gone, #1149): one in the tab, one approval on the server
  await expect.poll(async () => (await call(env, 'GET', '/api/approvals')).length, { timeout: 5000 }).toBe(1)
  await ask.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await shot('approval-card')
  await ask.getByRole('button', { name: /^Approve/ }).click()
  const said = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`))
  await expect.poll(said, { timeout: 60_000 }).toContain('Session page') // navigate returns title + url + 'Loaded.' only (850b9e4e1), not the page body
  expect(await said()).not.toContain('mcp failed')
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getType() === 'webview' && w.getURL().includes('127.0.0.1'))), { timeout: 20_000 }).toBe(true)
  await expect(page.locator('.bs-tab', { hasText: 'Session page' })).toBeVisible({ timeout: 20_000 })
  await shot('session-page-open')
  await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`, {})
  await call(env, 'PUT', '/api/acp/agents', { agents: [] }) // leave the shared worker as found
})

// The worker's server outlives this spec: leave the Bot on the default engine for the specs after it.
// Put the Bot back as found (patching skip/auto also drops the autonomy override), or the specs after it start in Careful.
let botBefore: Record<string, unknown> | undefined
test.beforeEach(async ({ env }) => { const b = (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === env.throwaway); botBefore = { skipPermissions: !!b.skipPermissions, autoMode: b.autoMode !== false } })
test.afterEach(async ({ env }) => { await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { ...botBefore, codingEngine: '' }).catch(() => undefined) })
