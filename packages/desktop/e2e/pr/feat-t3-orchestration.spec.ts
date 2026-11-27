import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, openSessions } from '../stage'

// A coding session's own agent delegates a helper over its per-session MCP host (fake engine, real server): the child lands in the sessions list naming its parent.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // the tab's git header and checkpoints ask routes the fake engine's sessions do not serve
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-orch-')), name); mkdirSync(d); for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', d, ...a]); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a coding session delegates a helper: it appears in the sessions list as a child of its parent', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark', 'one layout is enough: the feature is on the server')
  test.setTimeout(180_000)
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('orch-repo') })
  const parent = await call(env, 'POST', '/api/claude-code/sessions', { repoId: 'orch-repo', engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt: 'Parent task' })
  await openSessionTab(page, parent.id)
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('delegate Write the changelog entry')
  await msg.press('ControlOrMeta+Enter')
  const kids = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions').then((l) => l.filter((s: any) => s.delegatedBy === parent.id))
  await expect.poll(async () => (await kids()).length, { timeout: 30_000 }).toBe(1)
  const child = (await kids())[0]
  expect(child.title).toBe('Fake helper')
  expect(child.origin).toBe('agent')
  expect(child.agentId).toBe(parent.agentId)
  await expect(page.getByTestId('code-session').last().locator('.ct-scroll')).toContainText('Started by session "Parent task"', { timeout: 30_000 }) // the child opens its own tab, with the lineage note
  await openSessions(page)
  await expect(page.getByTestId('sessions-panel').locator(`[data-session="${child.id}"]`)).toBeVisible({ timeout: 20_000 })
})
