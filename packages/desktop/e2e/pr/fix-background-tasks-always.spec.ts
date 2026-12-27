import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// Real server and routes, fake engine (BOATHOUSE_FAKE_PROVIDER). "fgagents N" makes the fake start N FOREGROUND subagents (Agent calls with no result) and keep the turn open,
// so a message typed meanwhile is held. The held bubble says it waits on them, and Send now warns that it stops them.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-fgagents-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a message held behind foreground agents says so, and Send now warns it stops them', async ({ page, env }) => {
  test.setTimeout(180_000)
  const repo = mkRepo('fg-repo')
  const sid = (await call(env, 'POST', '/api/claude-code/sessions', { engine: 'claude-code', path: repo, workspace: 'current', prompt: 'start' })).id
  await openSessionTab(page, sid)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const take = tab.getByRole('button', { name: 'Take over' })
  if (await take.isVisible().catch(() => false)) await take.click()

  await call(env, 'POST', `/api/claude-code/sessions/${sid}/send`, { text: 'fgagents 3', steer: true }) // steered: the fake's turn is already open, so a plain send would be held
  await expect(tab.getByTestId('tl-group-status')).toHaveText('3 working', { timeout: 20_000 })
  await expect(tab.getByTestId('bgwork-row')).toHaveCount(0) // the turn waits for these: they are the turn, not work behind it
  await call(env, 'POST', `/api/claude-code/sessions/${sid}/send`, { text: 'hold this one' })
  const bubble = tab.locator('.ct-bubble', { hasText: 'hold this one' })
  await expect(bubble).toHaveClass(/queued/, { timeout: 20_000 })
  await expect(tab.locator('.ct-owner', { has: page.locator('.ct-bubble.queued') }).locator('.ct-owner-meta')).toContainText('Waiting on 3 agents')
  await expect(tab.getByTestId('ct-send-now')).toContainText('Send now (stops 3 agents)')
  await expect(tab.getByRole('button', { name: 'Send now (stops 3 agents)' })).toBeVisible()
})
