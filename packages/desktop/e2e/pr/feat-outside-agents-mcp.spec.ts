import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings › Connections › Claude Code › Outside agents: connect an agent (token + snippet shown once), see its activity after one real /mcp call, revoke it.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-outside-agents-mcp'
let repo = ''
test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true })
  repo = mkdtempSync(join(tmpdir(), 'oa-e2e-repo-'))
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})
test.afterAll(() => { if (repo) rmSync(repo, { recursive: true, force: true }) })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
/** One JSON-RPC tools/call to /mcp, the way an outside MCP client sends it. */
const mcp = (url: string, token: string, name: string) => fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) })
const open = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  await page.getByRole('button', { name: /Claude Code/ }).first().click()
}

test('outside agents: create a token, see the ready-to-paste snippet once, see its call in Activity, revoke it', async ({ page, env }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'oa-repo' }).catch(() => {}) // the worker's server is shared: the second project finds it there
  await open(page)
  const sec = page.getByRole('region', { name: 'Outside agents' })
  await sec.scrollIntoViewIfNeeded()
  await expect(sec.getByTestId('oa-empty')).toBeVisible()
  await shot('empty')

  await sec.getByRole('button', { name: 'Connect an agent' }).click()
  const dlg = page.getByRole('dialog', { name: 'Connect an agent' })
  await dlg.getByLabel('Name').fill('My terminal')
  await expect(dlg.getByRole('combobox', { name: 'Agent' })).toContainText('Claude Code') // a select, not free text
  await dlg.getByRole('combobox', { name: 'Repos' }).click()
  await page.getByRole('option', { name: 'Only the ones I pick' }).click()
  await expect(dlg.getByRole('button', { name: 'Create token' })).toBeDisabled() // a repo must be picked
  await dlg.getByRole('checkbox', { name: 'oa-repo' }).check()
  await shot('connect')
  await dlg.getByRole('button', { name: 'Create token' }).click()

  const made = page.getByRole('dialog', { name: 'Connect My terminal' })
  const snippet = made.getByTestId('oa-snippet')
  await expect(snippet).toContainText(`claude mcp add --transport http boathouse ${env.url.replace('localhost', '127.0.0.1')}/mcp --header "Authorization: Bearer bho_`)
  const token = /Bearer (bho_[\w-]+)/.exec((await snippet.textContent()) ?? '')![1]!
  await shot('snippet')
  await made.getByRole('button', { name: 'Done' }).click()
  await expect(made).toBeHidden()

  // The token works from this Mac, and its call shows in Activity; the token itself is never shown again.
  const r = await mcp(env.url, token, 'list_repos')
  expect(r.status).toBe(200)
  expect(await r.text()).toContain('oa-repo')
  await page.reload()
  await page.locator('.rail').waitFor()
  await open(page)
  const row = sec.getByTestId('oa-row')
  await expect(row).toContainText('My terminal')
  await expect(row).toContainText(`…${token.slice(-4)}`)
  await expect(sec).not.toContainText(token)
  await row.getByRole('button', { name: 'Activity' }).click()
  await expect(row.getByRole('list', { name: 'Activity of My terminal' })).toContainText('list_repos')
  await shot('activity')

  await row.getByRole('button', { name: 'Revoke' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click()
  await expect(sec.getByTestId('oa-empty')).toBeVisible()
  expect((await mcp(env.url, token, 'list_repos')).status).toBe(401)
})
