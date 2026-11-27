import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { showChat } from '../stage'

// "Other agents" against the scripted fake ACP agent (server/src/plugins/acp-engine/fakeacp.mjs): no gemini, claude, codex, opencode, grok or kiro is ever started.
const FAKE = join(import.meta.dirname, '../../../server/src/plugins/acp-engine/fakeacp.mjs')
process.env.BOATHOUSE_ACP_REGISTRY_FILE = join(import.meta.dirname, '../../../server/src/plugins/acp-engine/registry.fixture.json') // a local index: the registry is never fetched from the network in a test
const OUT = process.env.ACP_SHOTS ?? join(import.meta.dirname, '..', '..', 'test-results', 'screenshots', 'acp-engine')
let repo = ''
test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
  repo = mkdtempSync(join(tmpdir(), 'acp-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const shot = async (page: Page, name: string, theme: string) => { await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }

test('Other agents: add a custom agent in Settings, start a session from chat by name, approve one permission card', async ({ page, env, theme }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  const bot = env.throwaway
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'acp-repo' })

  // Settings > Models: the card, empty, then a preset (a select) and a custom command (the only free text).
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const card = page.locator('[data-setting="models.acp-agents"]')
  await card.scrollIntoViewIfNeeded()
  await expect(card).toContainText('No other agent yet')
  await expect(page.locator('[data-setting="models.coding-engine"] select option')).toContainText(['Claude Code', 'OpenCode', 'Codex', 'Other agent'])
  await shot(page, 'settings-empty', theme)
  // Browse agents: opened by the owner (never before), searchable, only entries that validate; a missing one shows the install command to copy.
  const reqs: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/acp/registry')) reqs.push(r.url()) })
  expect(reqs).toHaveLength(0)
  await card.getByRole('button', { name: 'Browse agents' }).click()
  const browse = card.getByRole('combobox', { name: 'Browse agents' })
  await browse.click()
  const list = page.getByRole('listbox', { name: 'Browse agents' })
  await expect(list.getByRole('option')).toHaveText(['Fixture Gemini', 'Fixture Uv Agent']) // binary-only and hostile entries are not shown
  await browse.fill('uv')
  await expect(list.getByRole('option')).toHaveText(['Fixture Uv Agent'])
  await expect(card).toContainText('use the built-in Claude Code / Codex connection') // adapters for the native engines are hidden, with a note
  await browse.fill('')
  await list.getByRole('option', { name: 'Fixture Gemini' }).click()
  const entry = card.locator('[data-registry-entry="fake-gem"]')
  await expect(entry).toContainText('Not installed')
  await expect(entry).toContainText('npm install -g @fixture/fakeacp-agent@1.2.3')
  await expect(card.getByLabel('Command')).toHaveValue('fakeacp-agent --acp')
  await expect(card.getByLabel('Name (optional)')).toHaveValue('Fixture Gemini')
  await expect(entry.getByRole('button', { name: 'Copy' })).toBeVisible()
  await shot(page, 'browse-agents', theme)
  expect(reqs.length).toBeGreaterThan(0)
  await card.getByRole('button', { name: 'Close browse' }).click()
  await card.getByRole('combobox', { name: 'Add an agent' }).click()
  await expect(page.getByRole('option')).toContainText(['Gemini CLI', 'OpenCode (native acp)', 'Grok', 'Kiro', 'Custom command'])
  await page.getByRole('option', { name: 'Custom command' }).click()

  // A command that is not on this Mac reads "Not installed" and is skipped.
  await card.getByLabel('Command').fill('/nonexistent/acp-agent --acp')
  await card.getByLabel('Name (optional)').fill('Ghost agent')
  await card.getByRole('button', { name: 'Add agent' }).click()
  const ghost = card.locator('[data-agent]', { hasText: 'Ghost agent' })
  await expect(ghost).toContainText('Not installed')
  await shot(page, 'settings-not-installed', theme)
  await ghost.getByRole('button', { name: 'Remove Ghost agent' }).click()
  await expect(ghost).toHaveCount(0)

  // The fake agent, named so "use gemini" finds it.
  await card.getByRole('combobox', { name: 'Add an agent' }).click()
  await page.getByRole('option', { name: 'Custom command' }).click()
  await card.getByLabel('Command').fill(`"${process.execPath}" "${FAKE}"`)
  await card.getByLabel('Name (optional)').fill('Gemini (fake)')
  await card.getByRole('button', { name: 'Add agent' }).click()
  const row = card.locator('[data-agent]', { hasText: 'Gemini (fake)' })
  await expect(row).toContainText('Ready to start')
  await expect(row.getByRole('switch', { name: 'Use Gemini (fake)' })).toBeChecked()
  await shot(page, 'settings-ready', theme)

  // From chat, by name: "use gemini for this".
  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false }) // Normal, so a shell command asks
  writeFileSync(env.fakeScript, JSON.stringify({
    ok: { match: 'acp-run-approve', tool: 'code', input: { action: 'start', repo, engine: 'gemini', prompt: 'EXEC: echo acp-approved > approved.txt', title: 'ACP approve', worktree: 'none' } },
  }))
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const sessions = async (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  await call(env, 'POST', '/api/sendPrompt', { agentId: bot, text: 'acp-run-approve', messageId: crypto.randomUUID() })
  for (let i = 0; i < 90 && !(await sessions()).some((x) => x.title === 'ACP approve'); i++) { // the start card (a write tool), if the mode asks
    const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined)
    await page.waitForTimeout(500)
  }
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'ACP approve')?.engine, { timeout: 60_000 }).toBe('acp')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'ACP approve')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')

  // One permission card: the exact command, nothing ran before the answer, then approve.
  await showChat(page) // a narrow window shows the session tab first
  const sc = page.locator('.approval.pending').filter({ hasText: 'echo acp-approved' })
  await expect(sc).toBeVisible()
  expect((await sessions()).find((x) => x.title === 'ACP approve')?.waiting?.detail).toContain('echo acp-approved')
  expect(existsSync(join(repo, 'approved.txt'))).toBe(false)
  await shot(page, 'session-waiting', theme)
  await sc.getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click')
  await expect.poll(() => existsSync(join(repo, 'approved.txt')), { timeout: 60_000 }).toBe(true)
  expect(readFileSync(join(repo, 'approved.txt'), 'utf8').trim()).toBe('acp-approved')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'ACP approve')?.state, { timeout: 60_000 }).not.toBe('failed')
  await shot(page, 'session-approved', theme)

  // Leave the shared worker as found.
  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
  await call(env, 'PUT', '/api/acp/agents', { agents: [] })
})
