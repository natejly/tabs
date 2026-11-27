import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startFakeOpenAI, writeFakeConfig, type FakeOpenAI } from '../../../server/src/plugins/opencode/fakeopenai'
import { expect, OPENCODE_BIN, OPENCODE_HOME, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { openStagePanel, showChat } from '../stage'

// REAL OpenCode (its own isolated HOME and XDG dirs, never the owner's config, auth or sessions) against a local fake OpenAI server: no model provider is ever called.
// The seams (BOATHOUSE_OPENCODE_BIN and _HOME) are set in e2e/fixtures.ts, before any spec's server starts, so this spec gets them whatever ran before it in the worker.
const BIN = OPENCODE_BIN
const HOME = OPENCODE_HOME

const OUT = process.env.OC_SHOTS ?? join(import.meta.dirname, '..', '..', 'test-results', 'screenshots', 'opencode')
let fake: FakeOpenAI
let repo = ''
test.beforeAll(async () => {
  if (!BIN) return
  fake = await startFakeOpenAI()
  writeFakeConfig(HOME, fake.url)
  repo = mkdtempSync(join(tmpdir(), 'oc-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})
test.afterAll(async () => { await fake?.close() })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
/** The fake model's script: reread on every call, so a spec rewrites it between turns. */
const script = (file: string, entries: Record<string, unknown>) => writeFileSync(file, JSON.stringify(entries))
const shot = async (page: Page, name: string, theme: string) => { await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }

test('OpenCode engine: pick it, run a session on the fake provider, see it in Computer, approve one command and deny another', async ({ page, env, theme }) => {
  test.skip(!BIN, 'opencode is not installed')
  test.setTimeout(240_000)
  const bot = env.throwaway
  const reachable = await call(env, 'GET', '/api/opencode/status?fresh=1')
  test.skip(reachable.state === 'not_installed', 'the server did not get the OpenCode test seams (an earlier spec started it)')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'oc-repo' })

  // Settings > Models: the default engine and the OpenCode status (installed, version, signed in).
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const row = page.locator('[data-setting="models.opencode"]')
  await expect(row).toBeVisible()
  await expect(row.getByText('Ready')).toBeVisible({ timeout: 30_000 })
  await expect(row).toContainText(/OpenCode \d+\.\d+\.\d+/)
  await expect(page.locator('[data-setting="models.coding-engine"] select')).toHaveValue('claude-code')
  // API keys and ChatGPT plan first (#1191), then the plugin cards: Claude plan and OpenCode, then (under Coding agents) Coding engine and Engine accounts.
  const order = await page.locator('.provider-routes > .card').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(order.slice(0, 6)).toEqual(['API keys', 'ChatGPT plan', 'Claude plan', 'OpenCode', 'Coding engine', 'Engine accounts'])
  await row.scrollIntoViewIfNeeded()
  await shot(page, 'settings-models', theme)

  // The Bot's own engine, from its editor.
  await page.locator(`.rail-bot[data-id="${bot}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByTestId('bot-settings')
  await dlg.getByText('More', { exact: true }).click()
  const sel = dlg.getByRole('combobox', { name: 'Coding engine' })
  await expect(sel).toHaveValue('')
  await expect(sel.locator('option')).toHaveText(['Use default', 'Claude Code', 'OpenCode', 'Codex', 'Cursor', 'Other agent'])
  await sel.scrollIntoViewIfNeeded()
  await sel.selectOption('opencode')
  await shot(page, 'bot-editor', theme)
  await dlg.getByRole('button', { name: /^Save/ }).click()
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.codingEngine).toBe('opencode')

  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false }) // Normal, so a shell command asks (the fixture puts the mode back after the test)

  // The Bot starts a coding session (the fake model calls claude_code_start); it runs on OpenCode.
  script(env.fakeScript, {
    ok: { match: 'oc-run-approve', tool: 'code', input: { action: 'start', repo: repo, prompt: 'SHELL: echo e2e-approved > approved.txt', title: 'OpenCode approve', worktree: 'none', model: 'fake/fake-1' } },
    no: { match: 'oc-run-deny', tool: 'code', input: { action: 'start', repo: repo, prompt: 'SHELL: echo e2e-denied > denied.txt', title: 'OpenCode deny', worktree: 'none', model: 'fake/fake-1' } },
  })
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const sessions = async (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const send = (text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: bot, text, messageId: crypto.randomUUID() })
  /** Approves the start card (a write tool) if the Bot's mode asks for it, until the session exists; the session's own command cards are never clicked here. */
  const started = async (title: string) => {
    for (let i = 0; i < 90 && !(await sessions()).some((x) => x.title === title); i++) {
      const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined)
      await page.waitForTimeout(500)
    }
  }

  await send('oc-run-approve')
  await started('OpenCode approve')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'OpenCode approve')?.engine, { timeout: 60_000 }).toBe('opencode')
  await expect.poll(async () => { const s = (await sessions()).find((x) => x.title === 'OpenCode approve'); if (s?.waiting?.toolName) return s.waiting.toolName; const ev = s ? await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`) : []; return `${s?.state} ${s?.error ?? ''} ${JSON.stringify(ev.map((e: any) => e.text ?? e.name ?? e.kind))}` }, { timeout: 60_000 }).toBe('Bash')
  // One ask, one place to answer: the approval card in the chat (the session card is gone, #1149). No second approval card, no "Needs you" message beside it.
  const card = page.locator('.approval.pending').first()
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(card.locator('.approval-context')).toContainText('OpenCode') // the context line names the engine (#1181)
  expect((await sessions()).find((x) => x.title === 'OpenCode approve')?.waiting?.detail).toContain('echo e2e-approved') // the exact command is what the owner is asked about
  await expect(page.getByRole('group', { name: /^Needs you: OpenCode approve/ })).toHaveCount(0)
  await expect(page.locator('.approval.pending')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(1)
  await shot(page, 'session-waiting', theme)
  await card.getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click')
  await expect.poll(() => existsSync(join(repo, 'approved.txt')), { timeout: 60_000 }).toBe(true)
  expect(readFileSync(join(repo, 'approved.txt'), 'utf8').trim()).toBe('e2e-approved')

  // The Computer tab lists it with the engine's name.
  await openStagePanel(page, 'Details')
  const computer = await openStagePanel(page, 'Computer')
  const listed = computer.locator('[data-session]').filter({ hasText: 'OpenCode approve' })
  await expect(listed).toBeVisible({ timeout: 20_000 })
  await expect(listed.locator('[data-engine="OpenCode"]')).toBeVisible()
  await shot(page, 'computer-sessions', theme)

  // A second session: the command is denied and never runs.
  await showChat(page) // 900px: the Computer panel has the window, and the start card to approve is in the chat
  await send('oc-run-deny')
  await started('OpenCode deny')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'OpenCode deny')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  await showChat(page) // 900px: the Computer panel has the window, the card is in the chat
  const card2 = page.locator('.approval.pending').first()
  await expect(card2).toBeVisible()
  await card2.getByRole('button', { name: /^Not now/ }).dispatchEvent('click') // the Deny button reads "Not now"
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'OpenCode deny')?.state, { timeout: 60_000 }).toBe('idle')
  expect(existsSync(join(repo, 'denied.txt'))).toBe(false)
  await shot(page, 'session-denied', theme)

  // Leave the shared worker as found: the Bot back on the default engine, sessions stopped.
  await call(env, 'PATCH', `/api/agents/${bot}`, { codingEngine: '' })
  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})

test('OpenCode models: switch them on in Settings > Models, pick an opencode: model for a Bot, switch them off', async ({ page, env, theme }) => {
  test.skip(!BIN, 'opencode is not installed')
  test.setTimeout(180_000)
  const bot = env.throwaway
  const reachable = await call(env, 'GET', '/api/opencode/status?fresh=1')
  test.skip(reachable.state === 'not_installed', 'the server did not get the OpenCode test seams (an earlier spec started it)')
  const MODEL = 'opencode:fake/fake-1'
  const modelOptions = async (label: string) => page.getByRole('combobox', { name: label, exact: true }).first().locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  await call(env, 'PUT', '/api/opencode/bot-models', { enabled: false })

  // Settings > Models: the card shows the switch, off. While it is off no picker offers an OpenCode model (only usable models are listed).
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const card = page.locator('[data-setting="models.opencode"]')
  await expect(card.getByText('Ready')).toBeVisible({ timeout: 30_000 })
  const sw = card.getByRole('switch', { name: 'Use OpenCode models for Bots' })
  await expect(sw).toBeVisible()
  await expect(sw).not.toBeChecked()
  expect((await modelOptions('Main model')).filter((v) => v.startsWith('opencode:'))).toEqual([])

  // On: the models of the OpenCode sign-in are listed in the card and become pickable, under their own group.
  await sw.click()
  await expect(sw).toBeChecked({ timeout: 30_000 })
  await expect(card).toContainText('1 model available: Fake 1 · fake')
  await shot(page, 'settings-opencode-models', theme)
  await expect.poll(async () => (await modelOptions('Main model')).filter((v) => v.startsWith('opencode:')), { timeout: 20_000 }).toEqual([MODEL])
  await expect(page.getByRole('combobox', { name: 'Main model', exact: true }).first().locator('optgroup[label="Your OpenCode sign-in"]')).toHaveCount(1)
  const providers = await call(env, 'GET', '/api/providers')
  expect(providers.find((p: { id: string }) => p.id === 'opencode')).toMatchObject({ connected: true, models: [{ id: MODEL, pays: 'plan' }] })
  // the route is owner only: no token, no switch
  expect((await fetch(env.url + '/api/opencode/bot-models', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"enabled":false}' })).status).toBe(401)

  // The Bot's own model, from its editor's Model select.
  await page.locator(`.rail-bot[data-id="${bot}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByTestId('bot-settings')
  await dlg.getByText('More', { exact: true }).click()
  const pick = dlg.getByRole('combobox', { name: 'Model', exact: true })
  await expect(pick.locator(`option[value="${MODEL}"]`)).toHaveCount(1)
  await pick.selectOption(MODEL)
  await shot(page, 'bot-editor-opencode-model', theme)
  await dlg.getByRole('button', { name: /^Save/ }).click()
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.model).toBe(MODEL)

  // Off again: the models leave every picker; the Bot keeps the id it was given and the editor shows it as not connected.
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  await card.getByRole('switch', { name: 'Use OpenCode models for Bots' }).click()
  await expect(card.getByRole('switch', { name: 'Use OpenCode models for Bots' })).not.toBeChecked({ timeout: 30_000 })
  await expect.poll(async () => (await modelOptions('Main model')).filter((v) => v.startsWith('opencode:')), { timeout: 20_000 }).toEqual([])
  expect((await call(env, 'GET', '/api/providers')).find((p: { id: string }) => p.id === 'opencode')).toMatchObject({ connected: false, models: [] })

  // Leave the shared worker as found.
  await call(env, 'PATCH', `/api/agents/${bot}`, { model: '' })
})
