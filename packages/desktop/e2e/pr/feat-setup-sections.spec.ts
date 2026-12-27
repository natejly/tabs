import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { deleteBotsItCreates, expect, IMPORT_HOME, setMainSize, shownChat, stubApi, test } from '../fixtures'
import { shotPath } from '../shot'

// The setup page's Browser, Projects, Apps, Phone and Your Bot rows. Fixture data only: the fixture Chrome, transcripts written here and a scripted
// Tailscale answer. Screenshots are of one row at a time, so nothing about this computer's own agents is in them.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })
const row = (page: Page, id: string) => dlg(page).locator(`li[data-section="${id}"]`)
async function openSetup(page: Page, env: Env, boot: () => Promise<void>) {
  await call(env, 'POST', '/api/onboarding/reset')
  await boot()
  await expect(dlg(page)).toBeVisible()
  // One ready agent opens the rows that wait for it.
  await expect(dlg(page).getByRole('button', { name: 'Start', exact: true })).toBeEnabled({ timeout: 30_000 })
}
async function open(page: Page, id: string) {
  const toggle = row(page, id).locator('.setup-line button')
  await toggle.focus()
  await page.keyboard.press('Enter') // every row opens from the keyboard
  const body = row(page, id).locator('.setup-body')
  await expect(body).toBeVisible()
  return body
}
/** Answers one desktop call from the test, and gives the app's own handler back afterwards (the app is shared by the worker's specs). */
async function fakeIpc(app: ElectronApplication, channel: string, reply: unknown) {
  await app.evaluate(({ ipcMain }, [c, r]) => {
    const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
    const kept = ((globalThis as any).__keptIpc ??= new Map<string, unknown>())
    if (!kept.has(c)) kept.set(c, all.get(c as string))
    all.set(c as string, () => r)
  }, [channel, reply] as const)
}
const restoreIpc = (app: ElectronApplication) => app.evaluate(({ ipcMain }) => {
  const all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
  for (const [c, h] of (globalThis as any).__keptIpc ?? []) all.set(c, h)
  ;(globalThis as any).__keptIpc = undefined
})
const shot = async (page: Page, id: string, name: string) => { await row(page, id).scrollIntoViewIfNeeded(); await row(page, id).screenshot({ path: shotPath('setup-sections', `${name}.png`) }) }

// Outside the temp folder, which the scan never offers.
let projects = ''
test.beforeAll(() => {
  projects = realpathSync(mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.fixture-projects-')))
  const make = (name: string, conversations: number, remote?: string) => {
    const dir = join(projects, name)
    mkdirSync(dir)
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'ignore' })
    git('init', '-q'); git('commit', '--allow-empty', '-q', '-m', 'x')
    if (remote) git('remote', 'add', 'origin', remote)
    const log = join(IMPORT_HOME, '.claude', 'projects', dir.replace(/[^A-Za-z0-9]/g, '-'))
    mkdirSync(log, { recursive: true })
    for (let i = 0; i < conversations; i++) {
      const file = join(log, `${name}-conversation-${i}.jsonl`)
      const at = new Date(Date.now() - (i + 1) * 3_600_000)
      writeFileSync(file, [{ type: 'user', cwd: dir, timestamp: at.toISOString(), message: { content: `Tidy ${name}, part ${i + 1}` } }, { type: 'assistant', cwd: dir, timestamp: at.toISOString(), message: { content: 'Done.' } }].map((l) => JSON.stringify(l)).join('\n') + '\n')
      utimesSync(file, at, at)
    }
  }
  make('webshop', 4, 'https://github.com/acme/webshop.git')
  make('notes-cli', 3)
  make('scratchpad-app', 1)
})
test.afterAll(() => { rmSync(projects, { recursive: true, force: true }) })

deleteBotsItCreates()
test.afterEach(async ({ env }) => { await restoreIpc(env.app); await call(env, 'POST', '/api/onboarding/complete') })

test('Projects: suggested folders in one line, review all, add with conversations', async ({ page, env, boot }) => {
  await openSetup(page, env, boot)
  await expect(row(page, 'projects')).toContainText('2 projects ready to add')
  const body = await open(page, 'projects')
  await body.getByRole('button', { name: 'Review all 3' }).click()
  await expect(body.getByRole('list', { name: 'Projects found' }).getByRole('checkbox')).toHaveCount(3)
  await expect(body).toContainText('4 conversations')
  await body.getByRole('button', { name: 'Select none' }).click()
  await expect(body.getByRole('button', { name: /^Add \d+ projects?$/ })).toBeDisabled()
  await body.getByRole('button', { name: 'Select all' }).click()
  await body.getByRole('checkbox', { name: /scratchpad-app/ }).focus()
  await page.keyboard.press('Space')
  await expect(body).toContainText('2 of 3 selected')
  await shot(page, 'projects', 'projects-review')
  await body.getByRole('checkbox', { name: /Also bring recent conversations/ }).check()
  await body.getByRole('button', { name: 'Add 2 projects' }).click()
  await expect(body).toContainText('Added: ')
  await expect(body).toContainText('Conversations brought in: 7')
  await expect(row(page, 'projects')).toContainText('2 added')
  const repos = (await call(env, 'GET', '/api/claude-code/config')).repos as { id: string; path: string }[]
  expect(repos.filter((r) => r.path.startsWith(projects))).toHaveLength(2)
  // Added folders are left out of the next look.
  await expect(body.getByRole('button', { name: 'Review all 1' })).toBeVisible()
  await shot(page, 'projects', 'projects-added')
  await body.getByRole('button', { name: 'Done' }).click()
  await expect(dlg(page)).toBeVisible()
  await expect(body).toHaveCount(0)
})

test('Browser: the fixture Chrome in the row, ticked once imported', async ({ page, env, boot }) => {
  await openSetup(page, env, boot)
  const body = await open(page, 'browser')
  await expect(body.getByLabel('Chrome profile')).toBeVisible()
  await expect(body).toContainText('Stays on this computer.')
  await shot(page, 'browser', 'browser')
  await body.getByRole('button', { name: 'Skip for now' }).click() // reads nothing: Import was not pressed
  await expect(body).toHaveCount(0)
  // The fixture profile has no cookies to read and a headless session has no keyring, so the import itself is answered here.
  await fakeIpc(env.app, 'chromeOwner:run', { ok: true, counts: { cookies: 12, sites: 2, passwords: 0, bookmarks: 3, history: 40 }, skipped: 0 })
  await fakeIpc(env.app, 'chromeOwner:status', { cookies: 12, sites: 2, passwords: 0, bookmarks: 3, history: 40, importedAt: 1 })
  const again = await open(page, 'browser')
  await again.getByRole('button', { name: 'Import', exact: true }).click()
  await again.getByRole('button', { name: 'Continue' }).click()
  await expect(row(page, 'browser')).toContainText('Imported')
  await expect(dlg(page)).toBeVisible()
})

test('Apps: a compact list', async ({ page, env, boot }) => {
  await openSetup(page, env, boot)
  const body = await open(page, 'apps')
  await expect(body.getByTestId('setup-apps').getByRole('listitem').first()).toBeVisible()
  await shot(page, 'apps', 'apps')
  await body.getByRole('button', { name: 'Done' }).click()
  await expect(body).toHaveCount(0)
})

test('Phone: three steps, a QR code, and Paired once a phone shows up', async ({ page, env, boot }) => {
  // Never the owner's tailnet.
  await fakeIpc(env.app, 'desktop:tailscaleStatus', { installed: true, connected: true, funnel: false, serveUrl: 'https://fixture.example.ts.net' })
  let paired = false
  await stubApi(page, /^\/api\/devices$/, () => ({ json: paired ? [{ id: 'd1', label: 'Fixture phone', kind: 'phone', revocable: true }] : [] }))
  await openSetup(page, env, boot)
  const body = await open(page, 'phone')
  await expect(body.locator('ol.sec-steps > li')).toHaveCount(3)
  await body.getByRole('button', { name: 'Show pairing code' }).click()
  await expect(body.getByRole('img', { name: 'Pairing QR code' })).toBeVisible()
  await shot(page, 'phone', 'phone')
  paired = true
  await expect(body).toContainText('Paired: Fixture phone', { timeout: 15_000 })
  await expect(row(page, 'phone').getByRole('img', { name: 'Done' })).toBeVisible()
})

test('Your Bot: saving keeps the page open; the first message goes out on Start', async ({ page, env, boot }) => {
  const main = async () => (await call(env, 'GET', '/api/agents') as { id: string; name: string; isMain: boolean }[]).find((a) => a.isMain)!
  const before = await main()
  await openSetup(page, env, boot)
  const body = await open(page, 'bot')
  await body.getByRole('button', { name: 'Kite' }).click()
  await body.getByLabel('Bot name').fill('Skipper')
  await body.getByLabel(/First message/).fill('Hello from setup')
  await shot(page, 'bot', 'bot')
  await body.getByLabel(/First message/).press('Enter')
  await expect(body).toHaveCount(0)
  await expect(dlg(page)).toBeVisible()
  await expect(row(page, 'bot')).toContainText('Skipper')
  expect((await main()).name).toBe('Skipper')
  await dlg(page).getByRole('button', { name: 'Start', exact: true }).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect(shownChat(page).root.getByText('Hello from setup').first()).toBeVisible({ timeout: 30_000 })
  await call(env, 'PATCH', `/api/agents/${before.id}`, { name: before.name })
})

test('light, 900px wide: nothing spills out of a row', async ({ page, env, boot }) => {
  const settings = await call(env, 'GET', '/api/settings')
  await call(env, 'PUT', '/api/settings', { ...settings, theme: 'light' })
  await setMainSize(env.app, page, 900, 700)
  await openSetup(page, env, boot)
  for (const id of ['bot', 'apps', 'projects']) {
    const body = await open(page, id)
    if (id === 'apps') await expect(body.getByRole('listitem').first()).toBeVisible()
    if (id === 'projects') await body.getByRole('button', { name: /^Review all/ }).click()
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth), id).toBeLessThanOrEqual(0)
    await shot(page, id, `light-900-${id}`)
  }
})

test('Sync and back up: opens the steps, asks for nothing, and can wait', async ({ page, env, boot }) => {
  await openSetup(page, env, boot)
  await expect(row(page, 'cloud')).toContainText('Sync and back up')
  const body = await open(page, 'cloud')
  await expect(body.getByRole('button', { name: 'Connect account' })).toBeVisible() // no Google account on the test server: that comes first
  await expect(body.getByRole('textbox')).toHaveCount(0)
  await shot(page, 'cloud', 'cloud')
  await body.getByRole('button', { name: 'Later' }).click()
  await expect(body).toHaveCount(0)
})
