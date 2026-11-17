import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type Page } from '@playwright/test'
import { deleteBotsItCreates, expect, stubApi, test } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { openSettingsPage } from '../settingsNav'

// First run: four skippable screens. The worker's data root is seeded as onboarded, so most tests reset it (what "Run setup again" does) and the upgrade test builds its own root.
// Fixture Chrome profiles only: the e2e main process reads no real Chrome and no Keychain (chromeOwner.ts e2eRoot). No real provider is signed in; the Claude plan is stubbed.
// ONBOARD_SHOTS=<dir> saves one screenshot per step at 1440 and 900 (large projects only).
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const status = (env: Env) => call(env, 'GET', '/api/onboarding')
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })
const entries = async (env: Env, id: string) => (await call(env, 'GET', `/api/agents/${id}/transcript?limit=50`)).entries.length as number
const agent = async (env: Env, id: string) => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === id)
const mainId = async (env: Env) => (await call(env, 'GET', '/api/agents')).find((a: { isMain: boolean }) => a.isMain).id as string
/** Open the flow at `step` as a fresh run (reset + saved position), the way a quit-and-relaunch finds it. */
async function openAt(page: Page, env: Env, boot: () => Promise<void>, step = 'welcome') {
  await call(env, 'POST', '/api/onboarding/reset')
  if (step !== 'welcome') await call(env, 'POST', '/api/onboarding/progress', { step })
  await boot()
  await expect(dlg(page)).toBeVisible()
}
const done = async (env: Env) => { await call(env, 'POST', '/api/onboarding/complete') }

deleteBotsItCreates()
test.afterEach(async ({ env }) => { await done(env) }) // leave the shared worker as seeded

test('Skip setup is visible on every step and ends the flow', async ({ page, env, boot }) => {
  for (const [step, marker] of [['welcome', 'Welcome to Boathouse'], ['model', 'Connect a model'], ['browser', 'Bring your browser'], ['bot', 'Your first Bot']] as const) {
    await openAt(page, env, boot, step)
    await expect(dlg(page).getByText(marker).first()).toBeVisible()
    await expect(dlg(page).getByText(`Step ${['welcome', 'model', 'browser', 'bot'].indexOf(step) + 1} of 4`)).toBeVisible()
    await dlg(page).getByRole('button', { name: 'Skip setup', exact: true }).click()
    await expect(dlg(page)).toHaveCount(0)
    await expect.poll(async () => (await status(env)).done).toBe(true)
    await page.reload(); await page.locator('.rail').waitFor()
    await expect(dlg(page)).toHaveCount(0) // done stays done across a relaunch
  }
})

test('every screen has its own skip, and walking them all lands in the chat', async ({ page, env, boot }) => {
  await openAt(page, env, boot)
  await dlg(page).getByRole('button', { name: 'Continue' }).click()
  await expect(dlg(page).getByRole('heading', { name: 'Connect a model' })).toBeVisible()
  await dlg(page).getByRole('button', { name: 'Do this later' }).click()
  const sheet = dlg(page).getByRole('region', { name: 'Bring your browser' })
  await expect(sheet.getByText('Optional. Import from Chrome so you stay signed in.')).toBeVisible()
  await expect(sheet.getByLabel('Chrome profile')).toBeVisible()
  await expect(sheet.getByLabel('Chrome profile').locator('option')).toHaveText(['Fixture Person (fixture@example.test)']) // the e2e fixture folder, never the owner's real profiles
  await expect(sheet).toContainText('Stays on this Mac. Bots never see your passwords or logins unless you hand a page to one.')
  expect((await status(env)).wizardSkipped).toContain('model')
  await sheet.getByRole('button', { name: 'Skip for now' }).click() // reads nothing from Chrome: Import was not pressed
  await expect(dlg(page).getByLabel('Bot name')).toBeVisible()
  await dlg(page).getByRole('button', { name: 'Skip, start with an empty chat' }).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toBeVisible()
  expect((await status(env)).done).toBe(true)
})

test('quit and resume: relaunching returns to the step you were on', async ({ page, env, boot }) => {
  await openAt(page, env, boot)
  await dlg(page).getByRole('button', { name: 'Continue' }).click()
  await expect.poll(async () => (await status(env)).wizardStep).toBe('model')
  await boot() // quit and reopen
  await expect(dlg(page).getByRole('heading', { name: 'Connect a model' })).toBeVisible()
  await dlg(page).getByRole('button', { name: 'Do this later' }).click()
  await expect.poll(async () => (await status(env)).wizardStep).toBe('browser')
  await boot()
  await expect(dlg(page).getByRole('region', { name: 'Bring your browser' })).toBeVisible()
  expect((await status(env)).show).toBe(true)
})

test('connect a model: the Claude plan row signs in (stubbed) and shows plain status', async ({ page, env, boot }) => {
  let enabled = false
  await stubApi(page, /^\/api\/claude-plan\/(status|config)$/, ({ method, body }) => {
    if (method === 'PUT') enabled = body?.enabled === true
    return { json: { state: 'signed_in', plan: 'Max', method: 'oauth', enabled, prewarm: false } }
  })
  await openAt(page, env, boot, 'model')
  const row = dlg(page).locator('[data-route="claude"]')
  await expect(row).toContainText('Found Claude Code on this Mac')
  await row.getByRole('button', { name: 'Connect' }).click()
  await expect(row).toContainText('Connected to your Claude plan')
  await expect(row.getByRole('img', { name: 'Connected' })).toBeVisible()
  await expect(dlg(page).getByRole('button', { name: 'Continue' })).toBeEnabled()
  await expect(dlg(page).getByRole('button', { name: 'Do this later' })).toBeVisible()
  await dlg(page).locator('[data-route="key"]').getByRole('button', { name: 'Add key' }).click()
  await expect(dlg(page).getByLabel('Provider')).toBeVisible()
  await expect(dlg(page).getByLabel('API key')).toHaveAttribute('type', 'password')
})

test('a starter card fills the box and sends nothing, in step 4 and in any empty chat', async ({ page, env, boot }) => {
  const main = await mainId(env)
  const sent = async () => (await call(env, 'GET', `/api/agents/${main}/transcript?limit=50`)).entries.map((e: any) => e.body).filter((b: any) => b.kind !== 'widget') // a background health notice may land in the chat; only messages and replies count
  const before = (await sent()).length
  await openAt(page, env, boot, 'bot')
  const cards = dlg(page).getByTestId('starter-cards')
  await expect(cards.getByRole('heading', { name: 'What can I do for you?' })).toBeVisible()
  await expect(cards.getByRole('button')).toHaveCount(6)
  await cards.getByRole('button', { name: /Summarize my open tabs/ }).click()
  await expect(dlg(page).getByRole('textbox', { name: /^Message / })).toHaveValue('Summarize my open tabs')
  await page.waitForTimeout(800)
  expect((await sent()).length, 'nothing ran').toBe(before)
  await dlg(page).getByRole('button', { name: 'Skip setup', exact: true }).click()

  const bot = await call(env, 'POST', '/api/agents', { name: 'Empty Starter' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  const empty = page.getByTestId('starter-cards')
  await expect(empty.getByRole('button')).toHaveCount(6)
  await empty.getByRole('button', { name: /Watch this page for changes/ }).click()
  await expect(page.locator('.composer textarea')).toHaveValue('Watch this page for changes')
  await page.waitForTimeout(800)
  expect(await entries(env, bot.id)).toBe(0)
  await expect(empty).toBeVisible() // still an empty chat: no message went out
})

test('name and face: picking a face renames a default-named Bot, and Skip keeps the choice', async ({ page, env, boot }) => {
  const main = await mainId(env)
  const was = await agent(env, main)
  try {
    await openAt(page, env, boot, 'bot')
    await dlg(page).getByLabel('Bot name').fill(was.name) // a default name: picking a face may rename
    await dlg(page).getByRole('group', { name: 'Pick a face' }).getByRole('button', { name: 'Kite' }).click()
    await dlg(page).getByRole('button', { name: 'Skip, start with an empty chat' }).click()
    await expect(dlg(page)).toHaveCount(0)
    const now = await agent(env, main)
    expect(now.avatar.mate.shape).toBe('triangle')
    expect(now.avatar.mate.color).toBe('sky')
  } finally {
    await call(env, 'PATCH', `/api/agents/${main}`, { name: was.name, avatar: was.avatar, avatarBy: was.avatarBy })
  }
})

test('Run setup again from Settings reopens Welcome on an onboarded install', async ({ page, env }) => {
  await done(env)
  await openSettingsPage(page, 'General')
  await page.getByRole('button', { name: 'Run setup again' }).click()
  await expect(dlg(page).getByText('Welcome to Boathouse')).toBeVisible()
  expect((await status(env)).done).toBe(false)
  await dlg(page).getByRole('button', { name: 'Skip setup', exact: true }).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect.poll(async () => (await status(env)).done).toBe(true)
})

test('upgrade: a data root that already holds a chat is never onboarded (even with an unfinished old wizard row)', async ({}, info) => {
  const here = dirname(fileURLToPath(import.meta.url))
  const desktopDir = join(here, '../..'), serverDir = join(here, '../../../server')
  const { spawnServer } = await import('../serverProc')
  const root = mkdtempSync(join(tmpdir(), 'boathouse-e2e-upgrade-'))
  const data = join(root, 'data'); mkdirSync(data, { recursive: true })
  const port = await new Promise<number>((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)) }) })
  const url = `http://localhost:${port}`
  const envs = { PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_VOICE_MOCK: '1', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '' }
  const up = async () => { for (let i = 0; i < 60; i++) { try { if ((await fetch(`${url}/health`)).ok) return } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 500)) } throw new Error('server did not start') }
  let server = spawnServer(serverDir, envs)
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    await up()
    const token = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')).token as string
    const env = { url, token }
    const id = await mainId(env)
    await call(env, 'POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'hello from before the upgrade' })
    await expect.poll(() => entries(env, id), { timeout: 20_000 }).toBeGreaterThan(1)
    server.kill()
    await new Promise((r) => setTimeout(r, 1500))
    // What an install from before this feature holds: an unfinished old wizard row and no "decided" mark.
    execFileSync('/usr/bin/sqlite3', [join(data, 'server.db')], { input: `DELETE FROM onboarding; INSERT INTO onboarding(id,agent_id,data) VALUES('state',NULL,'{"id":"state","done":false,"step":"gmail","wizardStep":"tour","wizardStarted":true}');` })
    server = spawnServer(serverDir, envs)
    await up()
    expect(await status(env)).toMatchObject({ show: false, done: true })
    app = await electron.launch({ args: [desktopDir, `--user-data-dir=${join(root, 'user')}`], env: { ...process.env, ...envs, BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' } })
    let page: Page | undefined
    for (let i = 0; i < 120 && !page; i++) { page = app.windows().find((p) => p.url() && p.url() !== 'about:blank' && isMainUrl(p.url())); if (!page) await new Promise((r) => setTimeout(r, 250)) }
    if (!page) throw new Error('main window did not open')
    await page.locator('.rail').waitFor()
    await page.waitForTimeout(2000) // the flow shows as soon as /api/onboarding answers
    await expect(page.getByRole('dialog', { name: 'Setup' })).toHaveCount(0)
    await expect(page.locator('.composer textarea')).toBeVisible()
  } finally {
    server.kill()
    await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
    rmSync(root, { recursive: true, force: true })
    void info
  }
})

test('screenshots: each step at 1440 and 900', async ({ page, env, boot, theme }, info) => {
  const dir = process.env.ONBOARD_SHOTS
  test.skip(!dir || !info.project.name.startsWith('large'), 'set ONBOARD_SHOTS, large projects only')
  mkdirSync(dir!, { recursive: true })
  const size = async (w: number, h: number) => { await env.app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h]) }
  try {
    for (const [w, h] of [[1440, 900], [900, 600]] as const) {
      await size(w, h)
      for (const [i, step] of ['welcome', 'model', 'browser', 'bot'].entries()) {
        await openAt(page, env, boot, step)
        await page.waitForTimeout(600)
        await page.screenshot({ path: join(dir!, `${i + 1}-${step}-${w}-${theme}.png`) })
      }
      await done(env); await boot()
      const bot = await call(env, 'POST', '/api/agents', { name: 'Shot Bot' })
      await page.reload(); await page.locator('.rail').waitFor()
      await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
      await page.getByTestId('starter-cards').waitFor(); await page.waitForTimeout(400)
      await page.screenshot({ path: join(dir!, `5-empty-chat-${w}-${theme}.png`) })
      await call(env, 'DELETE', `/api/agents/${bot.id}`)
    }
  } finally { await size(info.project.name.startsWith('large') ? 1600 : 900, info.project.name.startsWith('large') ? 1000 : 600) }
})
