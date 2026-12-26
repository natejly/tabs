import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test, shownChat } from '../fixtures'
import { isMainUrl } from '../mainWindow'
import { openSettingsPage } from '../settingsNav'

// First run and replay of the setup page (its agents and rows: feat-t3-setup). The worker's data root is seeded as onboarded, so these reset it
// (what "Run setup again" does) and the upgrade test builds its own root. No provider is signed in.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const status = (env: Env) => call(env, 'GET', '/api/onboarding')
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })
const opened = (page: Page, id: string) => dlg(page).locator(`li[data-section="${id}"] .setup-line button[aria-expanded="true"]`)
const entries = async (env: Env, id: string) => (await call(env, 'GET', `/api/agents/${id}/transcript?limit=50`)).entries.length as number
const agent = async (env: Env, id: string) => (await call(env, 'GET', '/api/agents')).find((a: { id: string }) => a.id === id)
const mainId = async (env: Env) => (await call(env, 'GET', '/api/agents')).find((a: { isMain: boolean }) => a.isMain).id as string
/** Open the page as a fresh run (reset + saved position), the way a quit-and-relaunch finds it. */
async function openAt(page: Page, env: Env, boot: () => Promise<void>, step = 'welcome') {
  await call(env, 'POST', '/api/onboarding/reset')
  if (step !== 'welcome') await call(env, 'POST', '/api/onboarding/progress', { step })
  await boot()
  await expect(dlg(page)).toBeVisible()
}
const done = async (env: Env) => { await call(env, 'POST', '/api/onboarding/complete') }

deleteBotsItCreates()
test.afterEach(async ({ env }) => { await done(env) }) // leave the shared worker as seeded

test('every position the five-step flow saved opens the one page, at its section', async ({ page, env, boot }) => {
  for (const step of ['welcome', 'model', 'apps', 'bot']) {
    await openAt(page, env, boot, step)
    await expect(dlg(page).getByRole('region', { name: 'Agents' })).toBeVisible()
    await expect(dlg(page).getByText(/Step \d of \d/)).toHaveCount(0)
    if (step === 'apps' || step === 'bot') await expect(opened(page, step)).toBeVisible()
  }
})

test('Run setup again from Settings opens the page from the top on an onboarded install', async ({ page, env }) => {
  await done(env)
  await openSettingsPage(page, 'General')
  await page.getByRole('button', { name: 'Run setup again' }).click()
  await expect(dlg(page).getByRole('heading', { level: 1 })).toBeVisible()
  expect((await status(env)).done).toBe(false)
  await page.keyboard.press('Escape')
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
  const envs = { PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', FIREWORKS_API_KEY: '' }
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
    const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
    const db = new Database(join(data, 'server.db'))
    db.prepare('DELETE FROM onboarding').run()
    db.prepare("INSERT INTO onboarding(id,agent_id,data) VALUES('state',NULL,?)").run(JSON.stringify({ id: 'state', done: false, step: 'gmail', wizardStep: 'tour', wizardStarted: true }))
    db.close()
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
    await expect(shownChat(page).box).toBeVisible()
  } finally {
    server.kill()
    await Promise.race([app?.close().catch(() => {}), new Promise((r) => setTimeout(r, 15_000))])
    rmSync(root, { recursive: true, force: true })
    void info
  }
})
