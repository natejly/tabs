import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSessionTab, openSessions } from '../stage'

// A coding session's own agent delegates a helper over its per-session MCP host (fake engine, real server): the child lands in the sessions list naming its parent.
test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) }) // the tab's git header and checkpoints ask routes the fake engine's sessions do not serve
test.afterEach(async ({ env }) => { // fake sessions stay live; the helper cap and the session cap are server-wide, so each case hands its slots back
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => {})
})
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

const startParent = async (page: any, env: any, repo: string, prompt: string) => {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo(repo) })
  const parent = await call(env, 'POST', '/api/claude-code/sessions', { repoId: repo, engine: 'claude-code', workspace: 'new', mode: 'skip', confirm: true, prompt })
  await openSessionTab(page, parent.id)
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')
  return { parent, tab }
}

test('Details: hand to a Bot and take it back, rename the title, fork the session', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark', 'one layout is enough')
  test.setTimeout(180_000)
  const { parent, tab } = await startParent(page, env, 'orch-ui-repo', 'Parent for the controls')
  const det = page.getByTestId('code-details').last()
  // Shared with: an owner-started session has no Bot yet; Hand to... lists only Bots not taking part.
  await expect(det.getByTestId('dp-bot')).toHaveCount(0)
  await det.getByTestId('dp-hand').getByRole('combobox').click()
  await page.getByRole('option').filter({ hasText: 'Throwaway' }).click()
  await expect(det.getByTestId('dp-bot')).toHaveCount(1)
  expect((await call(env, 'GET', `/api/claude-code/sessions/${parent.id}`)).bots).toContain(env.throwaway)
  await det.getByRole('button', { name: 'Remove Throwaway' }).click()
  await expect(det.getByTestId('dp-bot')).toHaveCount(0)
  expect((await call(env, 'GET', `/api/claude-code/sessions/${parent.id}`)).bots).not.toContain(env.throwaway)
  // Rename: Escape cancels, Enter saves, the server keeps it.
  await tab.getByTestId('ct-title').dblclick()
  await tab.getByTestId('ct-rename-input').fill('Never saved')
  await tab.getByTestId('ct-rename-input').press('Escape')
  await expect(tab.getByTestId('ct-title')).toHaveText('Parent for the controls')
  await tab.getByTestId('ct-title').dblclick()
  await tab.getByTestId('ct-rename-input').fill('Renamed by owner')
  await tab.getByTestId('ct-rename-input').press('Enter')
  await expect(tab.getByTestId('ct-title')).toHaveText('Renamed by owner')
  expect((await call(env, 'GET', `/api/claude-code/sessions/${parent.id}`)).title).toBe('Renamed by owner')
  // Fork: a second session in its own tab beside this one.
  const before = (await call(env, 'GET', '/api/claude-code/sessions')).length
  await det.getByTestId('dp-fork').click()
  await expect.poll(async () => (await call(env, 'GET', '/api/claude-code/sessions')).length, { timeout: 30_000 }).toBe(before + 1)
  const forked = (await call(env, 'GET', '/api/claude-code/sessions')).find((x: any) => x.forkedFrom?.sessionId === parent.id)
  expect(forked).toBeTruthy()
  await expect(page.getByTestId('code-session')).toHaveCount(2, { timeout: 20_000 })
})

test('Helpers: listed in Details, linked from the helper tab, nested under the parent in Sessions; delete is confirmed', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark', 'one layout is enough')
  test.setTimeout(180_000)
  const { parent, tab } = await startParent(page, env, 'orch-ui2-repo', 'Parent with helpers')
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('delegate Write the changelog entry')
  await msg.press('ControlOrMeta+Enter')
  const kids = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions').then((l) => l.filter((x: any) => x.delegatedBy === parent.id))
  await expect.poll(async () => (await kids()).length, { timeout: 30_000 }).toBe(1)
  const child = (await kids())[0]
  const helper = page.getByTestId('code-session').last() // the child opened its own tab
  await expect(helper.getByTestId('ct-helper-of')).toContainText('Helper of Parent with helpers', { timeout: 30_000 })
  // Details of the parent: a Helpers row for the child, and the Lineage list does not repeat it.
  await helper.getByTestId('ct-helper-of').click() // opens the parent's tab
  const parentTab = page.getByTestId('code-session').filter({ has: page.getByTestId('ct-title').filter({ hasText: 'Parent with helpers' }) })
  if (!(await page.getByTestId('code-details').count())) await parentTab.getByTestId('ct-details-toggle').click() // a split pane is narrow: Details starts closed
  const rows = page.getByTestId('dp-helpers').locator('[data-testid="dp-helper"]')
  await expect(rows.filter({ hasText: 'Fake helper' })).toHaveCount(1, { timeout: 30_000 })
  await page.getByRole('button', { name: 'Stop Fake helper' }).click() // Stop is offered only while the helper is live
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${child.id}`)).live, { timeout: 30_000 }).toBe(false)
  await expect(page.getByRole('button', { name: 'Stop Fake helper' })).toHaveCount(0, { timeout: 20_000 })
  // Sessions panel: the helper row is marked and directly under its parent.
  await openSessions(page)
  const panel = page.getByTestId('sessions-panel')
  const li = panel.locator(`li:has([data-session="${parent.id}"])`)
  await expect(li.locator('+ li')).toHaveClass(/ss-helper/, { timeout: 20_000 })
  await expect(li.locator('+ li').locator(`[data-session="${child.id}"]`)).toContainText('Helper')
  // Delete: confirm card, then the row and its open tab are gone (a live session's button is disabled).
  const kid = panel.locator(`li:has([data-session="${child.id}"])`)
  await expect(li.getByTestId('ss-delete')).toBeDisabled() // the parent is still live
  await kid.hover()
  await kid.getByTestId('ss-delete').click()
  await page.getByTestId('ss-delete-confirm').click()
  await expect.poll(async () => (await kids()).some((k) => k.id === child.id), { timeout: 20_000 }).toBe(false)
  await expect(panel.locator(`[data-session="${child.id}"]`)).toHaveCount(0, { timeout: 20_000 })
})
