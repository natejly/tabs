import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER). "agents N" makes the fake launch N background subagents (Agent call, "Async agent launched" result, task_started with tool_use_id);
// "finish agent K" sends the task_notification. The "N agents running" pill must follow the real start/end signals, settle when the process is ended, and stay clear after a resume.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-agents-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('agents running pill: 2 start, 1 finishes -> 1; ending the session hides it; resume shows no ghosts', async ({ page, env }) => {
  test.setTimeout(180_000)
  const repo = mkRepo('agents-repo')
  await page.keyboard.press('ControlOrMeta+i').catch(() => {})
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: repo, workspace: 'current', prompt: 'start' })).id
  const say = (text: string) => call(env, 'POST', `/api/claude-code/sessions/${sid}/send`, { text })
  await openSessionTab(page, sid)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()
  const msg = tab.getByLabel('Message to the session')
  await expect(msg).toBeEnabled()
  const pill = tab.getByTestId('ct-agents')
  const send = async (text: string) => { await say(text) }

  await expect(pill).toHaveCount(0) // nothing running yet
  await send('agents 2')
  await expect(pill).toContainText('2 agents running', { timeout: 20_000 })
  await send('finish agent 1')
  await expect(pill).toContainText('1 agent running', { timeout: 20_000 })
  await expect(pill).not.toContainText('agents running')

  // Ending the session (Force stop, /end) kills its process and the background agent with it.
  await msg.fill('/end'); await msg.press('Enter')
  await expect(pill).toHaveCount(0, { timeout: 20_000 })
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).live).toBe(false)
  const ends = ((await call(env, 'GET', `/api/claude-code/sessions/${sid}/events?after=0`)) as any[]).filter((e) => e.kind === 'task_end')
  expect(ends.map((e) => [e.toolUseId, e.status]).sort()).toEqual([['fa-1', 'completed'], ['fa-2', 'stopped']]) // the dead agent got an end of its own

  // Resume: a new process; the old run's agent is not counted again.
  await call(env, 'POST', `/api/claude-code/sessions/${sid}/resume`, {})
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${sid}`)).live, { timeout: 20_000 }).toBe(true)
  await expect(tab.getByLabel('Message to the session')).toBeEnabled({ timeout: 20_000 })
  await expect(pill).toHaveCount(0)
  await page.waitForTimeout(1500)
  await expect(pill).toHaveCount(0)
  await send('agents 1')
  await expect(pill).toContainText('1 agent running', { timeout: 20_000 }) // new run: exactly its own agent
})
