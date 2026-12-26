import type { Page } from '@playwright/test'
import { stub as stubSession } from '../codeSessionStub'
import { deleteBotsItCreates, expect, setMainSize, shownChat, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// The one-page setup: agents (install, sign in, paste the code), the section rows, Start, and reopening it. Every installer, sign-in and account is
// scripted in this file: nothing here runs an installer or signs anything in. No provider key, so no agent is ready until a script says so.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const status = (env: Env) => call(env, 'GET', '/api/onboarding')
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })
const agent = (page: Page, id: string) => dlg(page).locator(`li[data-agent="${id}"]`)
const section = (page: Page, id: string) => dlg(page).locator(`li[data-section="${id}"]`)
const start = (page: Page) => dlg(page).getByRole('button', { name: 'Start', exact: true })

type Id = 'claude' | 'codex' | 'antigravity' | 'cursor' | 'grok'
const NAMES: Record<Id, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', grok: 'Grok' }
function world(o: { installed?: Id[]; signed?: Id[]; failInstall?: Id[] } = {}) {
  const w = {
    installed: new Set<string>(o.installed), signed: new Set<string>(o.signed), fail: new Set<string>(o.failInstall), installs: [] as string[], codes: [] as string[], plan: false,
    job: undefined as any, polls: 0, claude: { phase: 'idle' } as any, codex: { phase: 'idle' } as any,
  }
  const rows = () => (Object.keys(NAMES) as Id[]).map((id) => ({ id, name: NAMES[id], installed: w.installed.has(id), outdated: false, owner: 'unknown', updateCommand: '', manual: false, installCommand: `curl -fsSL https://example.test/${id}.sh | bash`, advisory: { level: 'ok' }, updateRequired: [] }))
  const updates = () => ({ checks: false, auto: false, checkedAt: 0, rows: rows(), ...(w.job ? { job: w.job } : {}) })
  const cli = (id: Id) => ({ state: !w.installed.has(id) ? 'not_installed' : w.signed.has(id) ? 'signed_in' : 'signed_out', ...(w.signed.has(id) ? { plan: 'max' } : {}) })
  const answer = (method: string, url: URL, body: any): unknown => {
    const p = url.pathname
    if (p === '/api/provider-updates') {
      if (w.job && !w.job.done && ++w.polls >= 3) { const id = w.job.current as Id, ok = !w.fail.has(id); if (ok) w.installed.add(id); w.job = { ...w.job, current: undefined, done: true, results: { [id]: ok ? { ok } : { ok, error: 'Exited with code 1' } } } }
      return updates()
    }
    if (p === '/api/provider-updates/detected') return { agents: [] }
    if (p === '/api/provider-updates/cancel') { w.job = { ...w.job, current: undefined, done: true, results: {} }; return updates() }
    const install = /^\/api\/provider-updates\/(\w+)\/install$/.exec(p)
    if (install) { const id = install[1]!; w.installs.push(id); w.polls = 0; w.job = { kind: 'install', ids: [id], current: id, log: [`$ curl -fsSL https://example.test/${id}.sh | bash`, 'Downloading…'], results: {}, startedAt: 1 }; return updates() }
    if (p === '/api/claude-code/profile-status') return cli(url.searchParams.get('engine') === 'codex' ? 'codex' : 'claude')
    if (p === '/api/claude-plan/status' || p === '/api/claude-plan/config') { if (method === 'PUT') w.plan = body.enabled === true; return { ...cli('claude'), enabled: w.plan, prewarm: false } }
    if (p === '/api/claude-plan/signin/code') { w.codes.push(body.code); w.signed.add('claude'); w.claude = { phase: 'done' }; return { phase: 'waiting' } }
    if (p === '/api/claude-plan/signin') { if (method === 'POST') w.claude = { phase: 'waiting', url: 'https://claude.ai/oauth/test', needsCode: true }; if (method === 'DELETE') w.claude = { phase: 'idle' }; return w.claude }
    if (p === '/api/codex/login') { if (method === 'POST') w.codex = { phase: 'waiting', url: 'https://auth.openai.com/device', code: 'AB12-CD34' }; return w.codex }
    if (p === '/api/chatgpt') return { status: 'disconnected', sharing: false, usage: null, usageNote: '', manageUrl: '', planFallback: false }
    if (p === '/api/providers') return []
    if (p === '/api/acp/agents') return { agents: [], presets: [] }
    if (p === '/api/cursor/status' || p === '/api/grok/status') return { state: 'not_installed', enabled: true, models: [] }
    return undefined
  }
  return Object.assign(w, { answer })
}
type World = ReturnType<typeof world>

const exposed = new WeakSet<Page>()
let current: World | undefined
/** Answer the agent routes from `w`; the query string matters here (which engine), so this is not fixtures' stubApi. Call before boot(). */
async function script(page: Page, w: World) {
  current = w
  if (!exposed.has(page)) {
    exposed.add(page)
    await page.exposeFunction('__agentStub', (method: string, url: string, body: string | null) => current?.answer(method, new URL(url), body ? JSON.parse(body) : undefined) ?? null)
  }
  await page.addInitScript(() => {
    const real = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href)
      const reply = await (window as unknown as { __agentStub(m: string, u: string, b: string | null): Promise<unknown> }).__agentStub((init?.method ?? 'GET').toUpperCase(), url.href, typeof init?.body === 'string' ? init.body : null)
      return reply === null ? real(input, init) : new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } })
    }
  })
}

/** A first launch: the saved position cleared, the agents scripted. */
async function fresh(page: Page, env: Env, boot: () => Promise<void>, w: World) {
  await call(env, 'POST', '/api/onboarding/reset')
  await script(page, w)
  await boot()
  await expect(dlg(page)).toBeVisible()
}

test.use({ keys: false })
deleteBotsItCreates()
test.afterEach(async ({ env }) => { current = undefined; await call(env, 'POST', '/api/onboarding/complete') })

test('a missing agent is installed, signed in with a pasted code and ready, and only then can the owner Start', async ({ page, env, boot }) => {
  const w = world()
  await fresh(page, env, boot, w)
  await expect(dlg(page).getByRole('heading', { name: 'Welcome to Tabs' })).toBeVisible()
  await expect(start(page)).toBeDisabled()
  await expect(dlg(page).getByRole('button', { name: 'Start without an agent' })).toBeVisible()
  const claude = agent(page, 'claude')
  await expect(claude).toContainText('Not installed')
  await page.waitForTimeout(500)
  expect(w.installs, 'nothing installs until a click').toEqual([])

  await claude.getByRole('button', { name: 'Set up Claude Code' }).click()
  await expect(claude.locator('[aria-current="step"]')).toContainText('Install')
  await claude.getByText('Show command').click()
  await expect(claude.locator('.setup-cmd code')).toContainText('example.test/claude.sh')
  await expect(claude.getByLabel('Install log')).toContainText('Downloading')

  await expect(claude.locator('[aria-current="step"]')).toContainText('Sign in')
  expect(w.claude.phase, 'no sign-in opens by itself').toBe('idle')
  await claude.getByRole('button', { name: 'Open Claude Code sign-in' }).click()
  await expect(claude.locator('[aria-current="step"]')).toContainText('Paste the code')
  await expect(claude.getByRole('link', { name: 'Open the sign-in page' })).toBeVisible()
  await claude.getByLabel('Sign-in code').fill('code-from-the-page')
  await claude.getByRole('button', { name: 'Finish' }).click()

  await expect(claude).toContainText('Ready')
  await expect(claude).toContainText('max plan')
  await expect(claude).toContainText('Bots use it too')
  expect(w.codes).toEqual(['code-from-the-page'])
  expect(w.plan, 'the Claude plan is on for Bots').toBe(true)
  await expect(dlg(page).getByRole('heading', { name: 'You’re ready to start' })).toBeVisible()
  await expect(dlg(page).getByRole('button', { name: 'Start without an agent' })).toHaveCount(0)
  await start(page).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect(shownChat(page).box).toBeVisible()
  expect((await status(env)).done).toBe(true)
})

test('Set up all installs one at a time and opens the next agent when one is ready', async ({ page, env, boot }) => {
  const w = world()
  await fresh(page, env, boot, w)
  await dlg(page).getByRole('button', { name: 'Set up all' }).click()
  const claude = agent(page, 'claude'), codex = agent(page, 'codex')
  await expect(claude.locator('.setup-steps')).toBeVisible()
  await expect(codex.locator('.setup-steps')).toHaveCount(0)
  await expect(codex).toContainText('Waiting its turn')
  await expect.poll(() => w.installs, { timeout: 30_000 }).toEqual(['claude', 'codex', 'antigravity'])
  await claude.getByRole('button', { name: 'Open Claude Code sign-in' }).click()
  await claude.getByLabel('Sign-in code').fill('abc')
  await claude.getByRole('button', { name: 'Finish' }).click()
  await expect(claude).toContainText('Ready')
  await expect(codex.locator('[aria-current="step"]')).toContainText('Sign in')
  await codex.getByRole('button', { name: 'Open Codex sign-in' }).click()
  await expect(codex.locator('.setup-cmd code')).toHaveText('AB12-CD34')
  w.signed.add('codex'); w.codex = { phase: 'done' }
  await expect(codex).toContainText('Ready')
  // Antigravity's sign-in is its own: the command is shown to run, nothing is opened.
  await expect(agent(page, 'antigravity').locator('.setup-cmd code')).toHaveText('agy')
})

test('a failed install says why and can be tried again; Cancel closes the steps', async ({ page, env, boot }) => {
  const w = world({ failInstall: ['codex'] })
  await fresh(page, env, boot, w)
  const codex = agent(page, 'codex')
  await codex.getByRole('button', { name: 'Set up Codex' }).click()
  await expect(codex.getByRole('alert')).toContainText('Exited with code 1')
  await expect(codex.getByLabel('Install log')).toContainText('Downloading')
  expect(w.installs).toEqual(['codex'])
  w.fail.clear()
  await codex.getByRole('button', { name: 'Try again' }).click()
  await expect(codex.locator('[aria-current="step"]')).toContainText('Sign in')
  expect(w.installs).toEqual(['codex', 'codex'])
  await codex.getByRole('button', { name: 'Cancel' }).click()
  await expect(codex.locator('.setup-steps')).toHaveCount(0)
})

test('rows open one at a time, quitting resumes there, Esc and Start without an agent leave', async ({ page, env, boot }) => {
  await fresh(page, env, boot, world())
  const look = section(page, 'look').locator('.setup-line button')
  await expect(section(page, 'phone')).toContainText('Set up an agent first.')
  await expect(section(page, 'phone').locator('.setup-line button')).toBeDisabled()
  await look.focus(); await page.keyboard.press('Enter')
  await expect(look).toHaveAttribute('aria-expanded', 'true')
  await section(page, 'apps').locator('.setup-line button').click()
  await expect(look).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => (await status(env)).wizardStep).toBe('apps')
  await boot() // quit and reopen
  await expect(section(page, 'apps').locator('.setup-line button')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(dlg(page)).toHaveCount(0)
  await expect.poll(async () => (await status(env)).done).toBe(true)
  await boot()
  await expect(dlg(page)).toHaveCount(0)

  await call(env, 'POST', '/api/onboarding/reset')
  await boot()
  await dlg(page).getByRole('button', { name: 'Start without an agent' }).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect(shownChat(page).box).toBeVisible()
  expect((await status(env)).done).toBe(true)
})

test('with no agent, a first message typed for the Bot lands in the chat box unsent', async ({ page, env, boot }) => {
  await fresh(page, env, boot, world())
  await section(page, 'bot').getByRole('button', { name: 'Edit: Your Bot' }).click()
  await section(page, 'bot').getByPlaceholder(/^Message /).fill('hello from setup')
  await section(page, 'bot').getByRole('button', { name: 'Save' }).click()
  await dlg(page).getByRole('button', { name: 'Start without an agent' }).click()
  await expect(shownChat(page).box).toHaveValue('hello from setup')
  const main = (await call(env, 'GET', '/api/agents') as { id: string; isMain?: boolean }[]).find((a) => a.isMain)!
  expect(JSON.stringify(await call(env, 'GET', `/api/agents/${main.id}/transcript`))).not.toContain('hello from setup')
  await shownChat(page).box.fill('') // the draft is kept per chat: leave none behind
})

test('Settings reopens the page: About’s Welcome page row and a Get started row', async ({ page, env, boot }) => {
  await script(page, world({ installed: ['claude'], signed: ['claude'] }))
  await boot()
  await openSettingsPage(page, 'About')
  await page.getByRole('button', { name: 'Open the welcome page' }).click()
  await expect(dlg(page).getByRole('heading', { name: 'You’re ready to start' })).toBeVisible()
  await expect(agent(page, 'claude').getByRole('button', { name: 'Use Claude Code for Bots' })).toBeVisible() // signed in before: Bots only on a click
  await page.keyboard.press('Escape')
  await expect(dlg(page)).toHaveCount(0)
  await expect(page.locator('.settings-page'), 'leaving a reopened page stays where you were').toBeVisible()
  await openSettingsPage(page, 'General')
  await page.getByRole('region', { name: 'Get started' }).getByRole('button', { name: /^Look/ }).click()
  await expect(section(page, 'look').locator('.setup-line button')).toHaveAttribute('aria-expanded', 'true')
  expect((await status(env)).done, 'reopening does not reset anything').toBe(true)
})

test('a plugin’s row is listed by its order and opens like any other', async ({ page, env, boot }) => {
  await page.addInitScript(() => {
    (window as unknown as { __setupRows: unknown[] }).__setupRows = [{ id: 'sync', order: 35, title: () => 'Sync and back up', desc: () => 'Keep your setup on another computer.', action: () => 'Set up', useStatus: () => ({ done: false }), Body: () => null }]
  })
  await fresh(page, env, boot, world())
  await expect(section(page, 'sync')).toContainText('Keep your setup on another computer.')
  const ids = await dlg(page).locator('li[data-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')))
  expect(ids.indexOf('sync'), 'order 35: just before Apps (40)').toBe(ids.indexOf('apps') - 1)
  await section(page, 'sync').getByRole('button', { name: 'Set up: Sync and back up' }).click()
  await expect(section(page, 'sync').getByRole('region', { name: 'Sync and back up' })).toBeAttached()
  expect((await status(env)).wizardStep, 'a plugin row is not a saved position').toBe('welcome')
})

test('a coding session that says its agent is signed out offers Set up, which starts that agent’s steps', async ({ page, env }) => {
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const agents = await call(env, 'GET', '/api/agents') as { id: string; currentSessionId: string }[]
  await stubSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(() => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const r = await orig(input, init)
      if (!/\/api\/claude-code\/sessions(\/s1)?$/.test(new URL(String(input instanceof Request ? input.url : input), location.href).pathname)) return r
      const j = await r.json(), fail = (s: object) => ({ ...s, state: 'error', error: 'Not logged in. Please run /login' })
      return new Response(JSON.stringify(Array.isArray(j) ? j.map(fail) : fail(j)), { headers: { 'content-type': 'application/json' } })
    }
  })
  await script(page, world({ installed: ['claude'] }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  await page.getByTestId('ct-setup-agent').click()
  await expect(agent(page, 'claude').locator('[aria-current="step"]')).toContainText('Sign in')
})

test('screenshots: 1440 and 900 wide', async ({ page, env, boot, theme, size }) => {
  test.skip(size.width < 1000, 'sized here, large projects only')
  try {
    for (const [width, height] of [[1440, 900], [900, 650]] as const) {
      await setMainSize(env.app, page, width, height)
      const w = world({ installed: ['codex'], signed: ['codex'] })
      await fresh(page, env, boot, w)
      await expect(dlg(page).getByRole('heading', { name: 'You’re ready to start' })).toBeVisible()
      await page.screenshot({ path: shotPath('t3-setup', `page-${width}-${theme}.png`) })
      await agent(page, 'claude').getByRole('button', { name: 'Set up Claude Code' }).click()
      await expect(agent(page, 'claude').getByLabel('Install log')).toBeVisible()
      await page.screenshot({ path: shotPath('t3-setup', `install-${width}-${theme}.png`) })
      await agent(page, 'claude').getByRole('button', { name: 'Open Claude Code sign-in' }).click()
      await expect(agent(page, 'claude').getByLabel('Sign-in code')).toBeVisible()
      await dlg(page).getByRole('button', { name: 'Show more agents' }).click()
      await page.screenshot({ path: shotPath('t3-setup', `paste-${width}-${theme}.png`) })
      current = undefined
    }
  } finally { await setMainSize(env.app, page, size.width, size.height) }
})
