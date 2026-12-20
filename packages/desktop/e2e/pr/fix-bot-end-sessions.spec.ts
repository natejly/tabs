import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { openSessions, openSessionTab, showChat } from '../stage'

// A Bot ends a coding session with the `code` tool's end action (the fake provider scripts the call): the process stops, the record moves to history
// (stopped, not live) and the open tab shows "Ended by <Bot>" without a reload. The server, routes and tab are the production ones.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-end-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a Bot ends a running coding session: it moves to history and the tab says who ended it', async ({ page, env }) => {
  test.setTimeout(150_000)
  const repo = mkRepo('end-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await call(env, 'PATCH', `/api/agents/${env.throwaway}`, { autonomy: 'careful', skipPermissions: false, autoMode: false })
  writeFileSync(env.fakeScript, JSON.stringify({
    go: { match: 'zz-begin', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'end-repo', prompt: 'Add a farewell file', title: 'Session to end', worktree: 'none' } }], final: 'Started it.' },
    end: { match: 'zz-finish-it', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'end', session: 'Session to end' } }], final: 'Ended it.' },
  }))
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  const box = page.getByPlaceholder('Message Throwaway')
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approveChat = async () => { const b = page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 5000 }) }
  await box.fill('zz-begin'); await box.press('Enter')
  await expect.poll(async () => { await approveChat(); return (await sessions()).some((s) => s.title === 'Session to end') }, { timeout: 30_000 }).toBe(true)
  const s = (await sessions()).find((x) => x.title === 'Session to end')
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab.locator('.ct-title')).toHaveText('Session to end', { timeout: 20_000 })
  expect((await sessions()).find((x) => x.id === s.id).live).toBe(true) // the fake's turn never ends: it is running

  await showChat(page)
  await box.fill('zz-finish-it'); await box.press('Enter')
  await expect.poll(async () => { await approveChat(); return (await sessions()).find((x) => x.id === s.id)?.state }, { timeout: 30_000 }).toBe('stopped')
  const after = (await sessions()).find((x) => x.id === s.id)
  expect(after.live).toBe(false) // history, not running
  expect(after.sleepingAt).toBeUndefined()
  await openSessionTab(page, s.id)
  await expect(tab.getByTestId('ct-notice')).toContainText('Ended by Throwaway', { timeout: 20_000 })
  const tr = JSON.stringify(await call(env, 'GET', `/api/agents/${env.throwaway}/transcript`))
  expect(tr).toMatch(/Ended \\"Session to end\\" \(was mid-turn, the turn was cut\)\. History is kept/) // the Bot's result: what ended, and that history is kept
  const row = (await openSessions(page)).locator('.ss-row', { hasText: 'Session to end' }) // the Sessions list reads the record when it is shown
  await expect(row).toBeVisible()
  await expect(row).not.toContainText('Running', { timeout: 15_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.') // the transcript is kept
})
