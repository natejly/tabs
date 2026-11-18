import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startFakeOpenAI, writeFakeConfig, type FakeOpenAI } from '../../../server/src/plugins/opencode/fakeopenai'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openStagePanel } from '../stage'

// REAL OpenCode (its own isolated HOME and XDG dirs, never the owner's config, auth or sessions) against a local fake OpenAI server: no model provider is ever called.
// The server (spawned by the fixture) inherits these two seams, so they are set before it starts. A run that did not get them (the nightly suite, where an earlier spec started the server first) skips.
const BIN = ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].find(existsSync)
const HOME = mkdtempSync(join(tmpdir(), 'oc-e2e-'))
if (BIN) { process.env.BOATHOUSE_OPENCODE_BIN = BIN; process.env.BOATHOUSE_OPENCODE_HOME = HOME }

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
  const row = page.locator('[data-setting="models.opencode"]')
  await expect(row).toBeVisible()
  await expect(row.getByText('Ready')).toBeVisible({ timeout: 30_000 })
  await expect(row).toContainText(/OpenCode \d+\.\d+\.\d+/)
  await expect(page.locator('[data-setting="models.coding-engine"] select')).toHaveValue('claude-code')
  // Claude plan, then Coding engine in its own card, then OpenCode.
  const order = await page.locator('.provider-routes > .card').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(order.slice(0, 3)).toEqual(['Claude plan', 'Coding engine', 'OpenCode'])
  await row.scrollIntoViewIfNeeded()
  await shot(page, 'settings-models', theme)

  // The Bot's own engine, from its editor.
  await page.locator(`.rail-bot[data-id="${bot}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByText('More', { exact: true }).click()
  const sel = dlg.getByRole('combobox', { name: 'Coding engine' })
  await expect(sel).toHaveValue('')
  await expect(sel.locator('option')).toHaveText(['Use default', 'Claude Code', 'OpenCode'])
  await sel.scrollIntoViewIfNeeded()
  await sel.selectOption('opencode')
  await shot(page, 'bot-editor', theme)
  await dlg.getByRole('button', { name: /^Save/ }).click()
  await expect(dlg).toHaveCount(0)
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.codingEngine).toBe('opencode')

  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false }) // Normal, so a shell command asks (the fixture puts the mode back after the test)

  // The Bot starts a coding session (the fake model calls claude_code_start); it runs on OpenCode.
  script(env.fakeScript, {
    ok: { match: 'oc-run-approve', tool: 'claude_code_start', input: { repo: repo, prompt: 'SHELL: echo e2e-approved > approved.txt', title: 'OpenCode approve', worktree: 'none', model: 'fake/fake-1' } },
    no: { match: 'oc-run-deny', tool: 'claude_code_start', input: { repo: repo, prompt: 'SHELL: echo e2e-denied > denied.txt', title: 'OpenCode deny', worktree: 'none', model: 'fake/fake-1' } },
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
  // One ask, one place to answer: the session card carries Approve and Deny. No second approval card, no "Needs you" message beside it.
  const card = page.getByRole('group', { name: /^Coding "OpenCode approve"/ })
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(card).toContainText('OpenCode: Bash') // the card names the engine
  expect((await sessions()).find((x) => x.title === 'OpenCode approve')?.waiting?.detail).toContain('echo e2e-approved') // the exact command is what the owner is asked about
  await expect(page.getByRole('group', { name: /^Needs you: OpenCode approve/ })).toHaveCount(0)
  await expect(page.locator('.approval')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(1)
  await shot(page, 'session-waiting', theme)
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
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
  await send('oc-run-deny')
  await started('OpenCode deny')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'OpenCode deny')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  const card2 = page.getByRole('group', { name: /^Coding "OpenCode deny"/ })
  await expect(card2).toBeVisible()
  await card2.getByRole('button', { name: 'Deny', exact: true }).click()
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
  const dlg = page.getByRole('dialog')
  await dlg.getByText('More', { exact: true }).click()
  const pick = dlg.getByRole('combobox', { name: 'Model', exact: true })
  await expect(pick.locator(`option[value="${MODEL}"]`)).toHaveCount(1)
  await pick.selectOption(MODEL)
  await shot(page, 'bot-editor-opencode-model', theme)
  await dlg.getByRole('button', { name: /^Save/ }).click()
  await expect(dlg).toHaveCount(0)
  await expect.poll(async () => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === bot)?.model).toBe(MODEL)

  // Off again: the models leave every picker; the Bot keeps the id it was given and the editor shows it as not connected.
  await openSettingsPage(page, 'models')
  await card.getByRole('switch', { name: 'Use OpenCode models for Bots' }).click()
  await expect(card.getByRole('switch', { name: 'Use OpenCode models for Bots' })).not.toBeChecked({ timeout: 30_000 })
  await expect.poll(async () => (await modelOptions('Main model')).filter((v) => v.startsWith('opencode:')), { timeout: 20_000 }).toEqual([])
  expect((await call(env, 'GET', '/api/providers')).find((p: { id: string }) => p.id === 'opencode')).toMatchObject({ connected: false, models: [] })

  // Leave the shared worker as found.
  await call(env, 'PATCH', `/api/agents/${bot}`, { model: '' })
})
