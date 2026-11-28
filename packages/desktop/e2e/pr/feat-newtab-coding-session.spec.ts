import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Sessions panel composer (moved from the New tab, feat/sessions-tab-composer): pick project, engine, model and mode, type, Enter: the session's coding tab opens with the first message. Fake provider (no real claude, codex or model); engines are listed from a
// stub of GET /api/claude-code/engines (the unit tests cover the real readiness), the start itself is the real owner-only POST against the throwaway server and temp git repos.
test.use({ keys: false })
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/newtab-code'
// the composer is at the top of the Bot's Sessions panel
const openComposer = async (page: Page) => { if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i'); await openSessions(page); await expect(page.getByTestId('ncs').or(page.getByTestId('ncs-empty'))).toBeVisible() }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-ntc-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const ENGINES: any[] = [
  { id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [{ id: 'default', label: 'Default', isDefault: true }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }] },
  { id: 'codex', label: 'Codex', ready: true, decides: false, defaultWorkspace: 'new', models: [{ id: 'gpt-5-codex', label: 'GPT-5 Codex', isDefault: true }, { id: 'gpt-5-mini', label: 'GPT-5 Mini' }] },
  { id: 'cursor', label: 'Cursor', ready: false, hint: 'Sign in to Cursor in Settings.', preview: true, decides: true, defaultWorkspace: 'new', models: [] },
  { id: 'opencode', label: 'OpenCode', ready: false, hint: 'OpenCode is not installed.', decides: false, defaultWorkspace: 'new', models: [] },
]
const stubEngines = (page: Page, engines: unknown[]) => page.addInitScript((list) => {
  const orig = window.fetch.bind(window)
  ;(window as any).__starts = []
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.pathname === '/api/claude-code/sessions' && init?.method === 'POST') (window as any).__starts.push(JSON.parse(String(init.body)))
    return orig(input, init)
  }
}, engines)

test('Coding session on the New tab: choose project, engine, model, mode, Enter starts it and the New tab becomes the coding tab; choices are remembered', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${tag}.png` })
  const alpha = mkRepo('alpha-app'), beta = mkRepo('beta-api')
  const ids: Record<string, string> = {}
  for (const [n, p] of [['alpha-app', alpha], ['beta-api', beta]] as const) ids[n] = (await call(env, 'POST', '/api/claude-code/repos', { path: p })).repoId
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()

  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  await shot('1-composer')

  // engine + model picker (the chat composer's card): the rail lists engines, only ready ones can be picked
  const chip = ncs.getByRole('button', { name: /^Engine and model/ })
  await chip.click()
  const card = page.getByRole('dialog', { name: 'Choose an engine and model' })
  await expect(card.getByRole('button', { name: 'Cursor, set up in Settings' })).toHaveAttribute('data-ready', 'false')
  await expect(card.getByRole('button', { name: 'OpenCode, set up in Settings' })).toHaveAttribute('data-ready', 'false')
  await shot('2-engines')
  await card.getByRole('button', { name: 'Codex', exact: true }).click()
  await expect(card.getByRole('option', { name: 'GPT-5 Mini' })).toBeVisible() // the model list follows the rail
  await card.getByRole('button', { name: 'Claude Code', exact: true }).click()
  await card.getByRole('option', { name: 'Sonnet' }).click()
  await expect(chip).toContainText('Sonnet')

  // project is a menu, never free text, with an add item
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Add a project…' })).toBeVisible()
  await page.getByRole('menuitemcheckbox', { name: 'beta-api' }).click()
  await expect(ncs.getByRole('button', { name: 'Project: beta-api' })).toBeVisible()
  await ncs.getByRole('button', { name: /^Mode:/ }).first().click()
  await page.getByRole('menuitemcheckbox', { name: /Auto \(review/ }).click()
  await expect(ncs.getByRole('button', { name: 'Mode: Auto' })).toBeVisible()
  await ncs.getByRole('button', { name: 'Add context or options' }).click() // owner-only unless a Bot is picked in the + menu
  await expect(page.getByRole('menuitemcheckbox', { name: 'With: nobody' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ncs.getByRole('button', { name: 'Workspace: Current checkout' })).toBeVisible()
  await shot('3-chosen')

  // Shift+Enter is a newline; Enter starts
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Add a /health route')
  await box.press('Shift+Enter'); await box.type('and a test for it')
  await expect(box).toHaveValue('Add a /health route\nand a test for it')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(0)
  await box.press('Enter')

  const tab = page.locator('.stage-item[data-kind="code"]')
  await expect(tab).toHaveCount(1)
  const session = page.getByTestId('code-session')
  await expect(session.locator('.ct-owner .ct-bubble')).toContainText('Add a /health route')
  await shot('4-started')
  // co-input: the owner drives their own session at once: no Take over, and a message goes straight in
  await expect(session.getByRole('button', { name: 'Take over' })).toHaveCount(0)
  await expect(session.getByRole('button', { name: /^Permission: Auto/ })).toBeVisible() // the tab's chip is about this session's picked mode, not the home Bot's
  const reply = session.locator('.ct-composer textarea')
  await expect(reply).toBeEnabled()
  await reply.fill('also cover the 404 case'); await reply.press('Enter')
  await expect(session.locator('.ct-owner .ct-bubble').filter({ hasText: 'also cover the 404 case' })).toBeVisible()
  const sent = await page.evaluate(() => (window as any).__starts)
  expect(sent).toEqual([{ repoId: ids['beta-api'], engine: 'claude-code', model: 'sonnet', mode: 'review', workspace: 'current', prompt: 'Add a /health route\nand a test for it' }])
  const made = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title.startsWith('Add a /health route'))
  expect(made.source).toBe('user'); expect(made.origin).toBe('user'); expect(made.parent.agentId).toBe('owner')
  expect(made.cwd).not.toBe(beta) // its own worktree

  // back on the Sessions panel: the box was cleared by the send and the new session is in the list
  await openSessions(page)
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toHaveValue('')
  await expect(page.getByTestId('sessions-panel').locator('[data-session]', { hasText: 'Add a /health route' })).toHaveCount(1)
  // remembered: project, engine, model and mode come back on the next one
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  await expect(page.getByTestId('ncs').getByRole('button', { name: 'Project: beta-api' })).toBeVisible()
  await expect(page.getByTestId('ncs').getByRole('button', { name: /^Engine and model/ })).toContainText('Sonnet')
  await expect(page.getByTestId('ncs').getByRole('button', { name: 'Mode: Auto' })).toBeVisible()
  await page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' }).focus()
  await page.keyboard.press('Escape') // just blurs: there is no mode to go back to
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).not.toBeFocused()
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})

test('Coding session with no engine set up says where to set one up', async ({ page, theme, size }) => {
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  await stubEngines(page, ENGINES.map((e) => ({ ...e, ready: false, models: [], hint: 'Not set up' })))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const empty = page.getByTestId('ncs-empty')
  await expect(empty).toContainText('Set up Claude Code or Codex in Settings → Models')
  await expect(page.getByTestId('ncs')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/5-empty-${tag}.png` })
  await empty.getByRole('button', { name: 'Open Settings' }).click()
  await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
})

test('an owner-started session that finishes raises the Finished system banner (#1082, no in-app toast) while another tab is in front', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const repo = mkRepo('toast-app')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  for (const x of await call(env, 'GET', '/api/claude-code/sessions')) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined) // nothing from an earlier test is still running
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  // Looking at the window, not at the session: pinned like feat-code-notify-keys so the run does not depend on real focus
  await page.evaluate(() => { (Document.prototype as unknown as { hasFocus(): boolean }).hasFocus = () => true })
  await env.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; (w as unknown as { isFocused(): boolean }).isFocused = () => true })
  // The banner is captured at Notification.prototype.show in the main process: nothing reaches Notification Center.
  await env.app.evaluate(({ Notification }) => { const g = globalThis as unknown as { __notes: string[] }; g.__notes = []; Notification.prototype.show = function (this: { body: string }) { g.__notes.push(this.body) } })
  await openComposer(page)
  const box = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await box.fill('Finish me quickly'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const made = async () => (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title === 'Finish me quickly')
  await expect.poll(async () => !!(await made()), { timeout: 20_000 }).toBe(true)
  // another tab in front, so this one is in the background
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  const s = await made()
  const notes = () => env.app.evaluate(() => (globalThis as unknown as { __notes: string[] }).__notes)
  const done = () => notes().then((n) => n.includes('Finished: Finish me quickly'))
  // the finish is the server's to announce 1.5 s after a turn ends: nudge the session to finish again if the first one went by unannounced
  for (let i = 0; i < 3 && !(await done()); i++) {
    await call(env, 'POST', `/api/claude-code/sessions/${s.id}/steer`, { text: 'just finish', priority: 'now' }).catch(() => call(env, 'POST', `/api/claude-code/sessions/${s.id}/resume`, { prompt: 'just finish' }).catch(() => undefined))
    await expect.poll(done, { timeout: 14_000 }).toBe(true).catch(() => undefined)
  }
  expect(await done()).toBe(true)
  await expect(page.locator('[data-sileo-toast]')).toHaveCount(0) // the banner is the signal; the app shows no toast
  for (const x of await call(env, 'GET', '/api/claude-code/sessions')) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

test('an engine that decides shows why, warns on the current checkout, and the composer says where approvals go', async ({ page, theme, size }) => {
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  await stubEngines(page, ENGINES.map((e) => (e.id === 'cursor' ? { ...e, ready: true, models: [{ id: 'm', label: 'Composer', isDefault: true }] } : e)))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  await ncs.getByRole('button', { name: /^Engine and model/ }).click()
  const card = page.getByRole('dialog', { name: 'Choose an engine and model' })
  await card.getByRole('button', { name: 'Cursor', exact: true }).click()
  await card.getByRole('option', { name: 'Composer' }).click()
  await expect(ncs.getByTestId('ncs-decides')).toBeVisible()
  await expect(ncs.getByRole('button', { name: /^Mode:/ })).toHaveCount(0) // no mode to promise
  await expect(ncs.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible() // an engine that cannot EnterWorktree defaults to its own worktree
  await expect(ncs.getByTestId('ncs-warn')).toHaveCount(0) // a new worktree: no warning
  await ncs.getByRole('button', { name: /^Workspace:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Current checkout' }).click() // an explicit pick wins
  await expect(ncs.getByTestId('ncs-warn')).toContainText('decides what it asks')
  await expect(ncs.getByTestId('ncs-warn')).toContainText('current checkout')
  await page.screenshot({ path: `${SHOTS}/7-decides-${tag}.png` })
  await ncs.getByRole('button', { name: /^Engine and model/ }).click()
  await page.getByRole('dialog', { name: 'Choose an engine and model' }).getByRole('button', { name: 'Claude Code', exact: true }).click()
  await page.getByRole('dialog', { name: 'Choose an engine and model' }).getByRole('option', { name: 'Sonnet' }).click()
  await expect(ncs.getByRole('button', { name: /^Mode:/ }).first()).toBeVisible() // a Claude Code session has one
})

test('Scratch in the project select starts a scratch session (no repo), with the picked mode', async ({ page, env, theme, size }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  // scratch folders go to a temp root, never the owner's ~/boathouse-scratch
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'cc-ntc-scratch-'))), 'scratch')
  await call(env, 'PUT', '/api/claude-code/config', { ...(await call(env, 'GET', '/api/claude-code/config')), scratchRoot: root })
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'No Repo' }).click()
  await expect(ncs.getByRole('button', { name: 'Workspace: Scratch folder' })).toBeVisible() // a scratch folder is its own workspace
  await page.screenshot({ path: `${SHOTS}/8-scratch-${tag}.png` })
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Try out a small idea'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const sent = await page.evaluate(() => (window as any).__starts)
  expect(sent[0]).toMatchObject({ repoId: 'scratch', scratch: true, engine: 'claude-code' })
  expect(sent[0].workspace).toBeUndefined()
  const made = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title === 'Try out a small idea')
  expect(made.scratch).toBe(true); expect(made.origin).toBe('user')
  await expect(page.getByTestId('code-session').locator('.ct-owner .ct-bubble')).toHaveCount(1)
  for (const x of await call(env, 'GET', '/api/claude-code/sessions')) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

test('With: another Bot starts the session with that Bot and is not remembered; Act on its own asks first and is never persisted', async ({ page, env, theme, size }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('with-app') })
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('boathouse.newtab.coding') ?? '{}'))

  // Act on its own: pick Ask first (remembered), then ask for Act: a confirmation, Cancel keeps Ask, Turn on sets it for this box only
  await ncs.getByRole('button', { name: /^Mode:/ }).first().click()
  await page.getByRole('menuitemcheckbox', { name: /^Ask first/ }).click()
  await expect(ncs.getByRole('button', { name: 'Mode: Ask first' })).toBeVisible()
  await ncs.getByRole('button', { name: /^Mode:/ }).first().click()
  await page.getByRole('menuitemcheckbox', { name: /^Act on its own/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(ncs.getByRole('button', { name: 'Mode: Ask first' })).toBeVisible()
  await ncs.getByRole('button', { name: /^Mode:/ }).first().click()
  await page.getByRole('menuitemcheckbox', { name: /^Act on its own/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect(ncs.getByRole('button', { name: 'Mode: Act on its own' })).toBeVisible()
  expect((await stored()).mode).toBeUndefined() // never written down

  // With: another Bot
  await ncs.getByRole('button', { name: 'Add context or options' }).click()
  const opts = page.getByRole('menuitemcheckbox')
  expect(await opts.count()).toBeGreaterThan(1)
  await opts.nth(1).click()
  await expect(ncs.getByTestId('ncs-with')).toBeVisible()
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Pair on this'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const sent = await page.evaluate(() => (window as any).__starts)
  expect(sent[0].botId).toBeTruthy()
  expect(sent[0].mode).toBe('act')
  const made = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title === 'Pair on this')
  expect(made.bots ?? []).toContain(sent[0].botId)
  expect((await stored()).mode).toBeUndefined()

  // neither is remembered
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  await expect(page.getByTestId('ncs').getByTestId('ncs-with')).toHaveCount(0)
  expect((await stored()).mode).toBeUndefined()
  for (const x of await call(env, 'GET', '/api/claude-code/sessions')) if (x.live) await call(env, 'POST', `/api/claude-code/sessions/${x.id}/stop`).catch(() => undefined)
})

test('the Workspace default follows the engine (Claude Code: current checkout, Codex: new worktree) until the owner picks one', async ({ page }) => {
  await stubEngines(page, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  const pick = async (engine: string) => {
    await ncs.getByRole('button', { name: /^Engine and model/ }).click()
    await page.getByRole('dialog', { name: 'Choose an engine and model' }).getByRole('button', { name: engine, exact: true }).click()
    await page.getByRole('dialog', { name: 'Choose an engine and model' }).getByRole('option').first().click()
  }
  await pick('Claude Code')
  await expect(ncs.getByRole('button', { name: 'Workspace: Current checkout' })).toBeVisible()
  await pick('Codex')
  await expect(ncs.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible()
  await ncs.getByRole('button', { name: /^Workspace:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Current checkout' }).click()
  await pick('Claude Code')
  await expect(ncs.getByRole('button', { name: 'Workspace: Current checkout' })).toBeVisible()
  await pick('Codex')
  await expect(ncs.getByRole('button', { name: 'Workspace: Current checkout' })).toBeVisible() // an explicit pick sticks
})
