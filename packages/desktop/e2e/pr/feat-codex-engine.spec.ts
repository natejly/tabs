import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { openStagePanel, showChat } from '../stage'

// The Codex engine against the scripted fake CLI (server/src/plugins/codex-cli/fakecodex.mjs, isolated HOME and CODEX_HOME; BOATHOUSE_CODEX_BIN/_HOME are set in e2e/fixtures.ts): no `codex` and no OpenAI account is ever touched.
const OUT = process.env.CODEX_SHOTS ?? join(import.meta.dirname, '..', '..', 'test-results', 'screenshots', 'codex-engine')
let repo = ''
test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
  repo = mkdtempSync(join(tmpdir(), 'codex-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const shot = async (page: Page, name: string, theme: string) => { await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }

// The session tab's git header asks for /git, which the fake engine's sessions do not serve: that 404 is expected (same as the other code-tab specs).
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

test('Codex engine: the Apps tile and page, pick Codex for a Bot, approve one command, see its output, Stop ends it', async ({ page, env, theme }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  const bot = env.throwaway
  expect((await call(env, 'GET', '/api/codex/status?fresh=1')).state).toBe('ready')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'codex-repo' })

  // Connections > Apps: a Codex tile (with the standard on/off), opening the Codex page.
  await openSettingsPage(page, 'connections')
  const tile = page.locator('.app-card', { hasText: 'Codex' }).first()
  await expect(tile).toBeVisible()
  await tile.scrollIntoViewIfNeeded()
  await shot(page, 'apps-tile', theme)
  await tile.click()
  const view = page.getByRole('region', { name: 'Codex status' })
  await expect(view.getByText('Ready')).toBeVisible({ timeout: 30_000 })
  await expect(view).toContainText('Codex 0.0.0')
  await expect(view).toContainText('Signed in with ChatGPT')
  await expect(page.getByRole('region', { name: 'Codex sessions' })).not.toContainText('Codex approve') // earlier specs in the worker leave stopped Codex sessions behind: this one's own has not started
  await expect(page.getByRole('switch', { name: 'Use Codex for new coding sessions' })).toHaveCount(0) // the default engine is set in one place: Models > Coding agents
  await shot(page, 'app-view', theme)

  // Settings > Models: the status card and the engine in the default select.
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const row = page.locator('[data-setting="models.codex"]')
  await expect(row.getByText('Ready')).toBeVisible({ timeout: 30_000 })
  await expect(row).toContainText(/Codex \d+\.\d+\.\d+/)
  await expect(page.locator('[data-setting="models.coding-engine"] select option')).toContainText(['Claude Code', 'OpenCode', 'Codex'])
  await row.scrollIntoViewIfNeeded()
  await shot(page, 'settings-models', theme)

  // The Bot's own engine, from its editor.
  await page.locator(`.rail-bot[data-id="${bot}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByTestId('bot-settings') // the Details tab's settings (#1230)
  await dlg.getByText('More', { exact: true }).click()
  const sel = dlg.getByRole('combobox', { name: 'Coding engine' })
  await expect(sel.locator('option')).toHaveText(['Use default', 'Claude Code', 'OpenCode', 'Codex', 'Cursor', 'Other agent'])
  await sel.scrollIntoViewIfNeeded()
  await sel.selectOption('codex')
  await shot(page, 'bot-editor', theme)
  await dlg.getByRole('button', { name: /^Save/ }).click()
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.codingEngine).toBe('codex')
  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false }) // Normal, so a shell command asks

  const pidFile = join(repo, 'long.pid')
  writeFileSync(env.fakeScript, JSON.stringify({
    ok: { match: 'cx-run-approve', tool: 'code', input: { action: 'start', repo, prompt: 'SHELL: echo codex-approved > approved.txt && echo streamed-to-terminal', title: 'Codex approve', worktree: 'none' } },
    long: { match: 'cx-run-long', tool: 'code', input: { action: 'start', repo, prompt: `SHELL: echo $$ > ${pidFile}; sleep 300`, title: 'Codex long', worktree: 'none' } },
  }))
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const sessions = async (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const send = (text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: bot, text, messageId: crypto.randomUUID() })
  /** Approves the start card (a write tool) if the Bot's mode asks for it, until the session exists; the session's own command cards are never clicked here. */
  const started = async (title: string) => {
    for (let i = 0; i < 90 && !(await sessions()).some((x) => x.title === title); i++) {
      await showChat(page) // at 900px the Stage has the window and the start card is in the chat
      const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined)
      await page.waitForTimeout(500)
    }
  }

  await send('cx-run-approve')
  await started('Codex approve')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Codex approve')?.engine, { timeout: 60_000 }).toBe('codex')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Codex approve')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  const card = page.locator('.approval.pending').filter({ hasText: 'echo codex-approved' })
  await expect(card).toBeVisible()
  await expect(card.locator('.approval-context')).toContainText('Codex') // the context line names the engine (#1181)
  expect((await sessions()).find((x) => x.title === 'Codex approve')?.waiting?.detail).toContain('echo codex-approved') // the exact command is what the owner is asked about
  expect(existsSync(join(repo, 'approved.txt'))).toBe(false) // nothing ran before the answer
  await shot(page, 'session-waiting', theme)
  await card.getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click')
  await expect.poll(() => existsSync(join(repo, 'approved.txt')), { timeout: 60_000 }).toBe(true)
  expect(readFileSync(join(repo, 'approved.txt'), 'utf8').trim()).toBe('codex-approved')
  // the command's output streamed into the session's terminal log
  const id = (await sessions()).find((s) => s.title === 'Codex approve')!.id
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${id}/term?after=0`)).text, { timeout: 30_000 }).toContain('streamed-to-terminal')

  // The Computer tab lists it with the engine's name.
  await openStagePanel(page, 'Details')
  const computer = await openStagePanel(page, 'Computer')
  const listed = computer.locator('[data-session]').filter({ hasText: 'Codex approve' })
  await expect(listed).toBeVisible({ timeout: 20_000 })
  await expect(listed.locator('[data-engine="Codex"]')).toBeVisible()
  await shot(page, 'computer-sessions', theme)

  // A long command: approve it, then Stop ends the session and the command with it.
  await send('cx-run-long')
  await started('Codex long')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Codex long')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  await showChat(page)
  await page.locator('.approval.pending').first().getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click')
  await expect.poll(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '', { timeout: 30_000 }).toBe(true)
  const cmd = Number(readFileSync(pidFile, 'utf8').trim())
  const long = (await sessions()).find((s) => s.title === 'Codex long')!
  expect(alive(cmd) && alive(long.pid)).toBe(true)
  await shot(page, 'session-running', theme)
  await call(env, 'POST', `/api/claude-code/sessions/${long.id}/stop`)
  await expect.poll(() => alive(cmd) || alive(long.pid), { timeout: 15_000 }).toBe(false)
  await expect.poll(async () => (await sessions()).find((s) => s.id === long.id)?.live, { timeout: 15_000 }).toBe(false)

  // The app page lists both, filtered to Codex.
  await openSettingsPage(page, 'connections')
  await page.locator('.app-card', { hasText: 'Codex' }).first().click()
  const list = page.getByRole('region', { name: 'Codex sessions' })
  await expect(list).toContainText('Codex approve')
  await expect(list).toContainText('Codex long')
  await shot(page, 'app-view-sessions', theme)

  // Leave the shared worker as found.
  await call(env, 'PATCH', `/api/agents/${bot}`, { codingEngine: '' })
  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
