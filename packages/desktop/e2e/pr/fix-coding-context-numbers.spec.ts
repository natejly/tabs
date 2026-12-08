import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

// The coding composer's context ring takes its numbers from the engine's usage (fake SDK, real server): the window of the model in use (Opus 5.5 = 1M, from providers/caps.ts),
// input + cache tokens of the latest reply, and a compaction drops it. The hover lists the categories like the Bot's ring.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-ctx-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-q', '-m', 'init']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('the coding ring shows the reply\'s input + cache tokens over the model window, and a compaction drops it', async ({ page, env }) => {
  test.setTimeout(240_000)
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: mkRepo('ctx-repo'), engine: 'claude-code', prompt: 'Start', workspace: 'current' })
  await showChat(page)
  await openSessionTab(page, started.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('ctx 300000')
  await msg.press('Enter')
  const ring = tab.getByTestId('ct-context')
  await expect(ring).toBeVisible({ timeout: 30_000 })
  await ring.hover()
  const pop = page.locator('.ctx-pop')
  await expect(pop).toContainText('Context 30% full')
  await expect(pop).toContainText('300,000 / 1,000,000 tokens')
  await expect(pop).toContainText('Cached: 100%')

  await msg.fill('compact 20000')
  await msg.press('Enter')
  await expect(pop).toContainText('Context 2% full', { timeout: 30_000 })
  await expect(pop).toContainText('20,000 / 1,000,000 tokens')

  await msg.fill('ctx 90000')
  await msg.press('Enter')
  await expect(pop).toContainText('90,000 / 1,000,000 tokens', { timeout: 30_000 })
  const s = await call(env, 'GET', `/api/claude-code/sessions/${started.id}`)
  expect(s.context).toMatchObject({ tokens: 90_000, max: 1_000_000, pct: 9 })
})
