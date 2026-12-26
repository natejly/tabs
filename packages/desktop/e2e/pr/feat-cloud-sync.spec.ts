import type { Page, TestInfo } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// Every /api/apps/cloudsync call is stubbed: nothing reaches Cloudflare or Google.
type Call = { method: string; path: string; body: any }
const now = Date.now()
const COMMAND = 'npx tabs-cloud setup --client-id 1234567890-abcdefg.apps.googleusercontent.com --email owner@example.com'
const off = {
  connected: false, device: { id: 'd1', name: 'Desk computer' }, accounts: [{ id: 'g1', email: 'owner@example.com', invalid: false }], setupCommand: COMMAND,
  sessions: { on: false, count: 0 }, backup: { on: false, ready: false }, running: false,
}
const on = () => ({
  ...off, connected: true, url: 'https://tabs-cloud.example.workers.dev', email: 'owner@example.com',
  sessions: { on: true, lastAt: now - 120_000, count: 3 }, backup: { on: false, ready: false }, usage: { bytes: 1_300_000, max: 400 * 1024 * 1024 },
  devices: [{ id: 'd1', name: 'Desk computer', created: now - 9e8, seen: now, current: true }, { id: 'd2', name: 'Travel laptop', created: now - 9e8, seen: now - 3_600_000, current: false }],
})
const session = { id: 'far1', title: 'Fix the login redirect', project: 'website', engine: 'claude-code', branch: 'fix/login', device: 'Travel laptop', updatedAt: now - 3_600_000, turns: 3, running: false, here: false }
const detail = { ...session, prompt: 'Fix the login redirect', lines: [{ who: 'owner', text: 'The login page sends people back to the start. Fix it.' }, { who: 'assistant', text: 'The redirect drops the query string. I kept it and added a test.' }, { who: 'note', text: 'Ran the tests: 12 passed.' }] }

const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: shotPath('cloud-sync', `${info.project.name}-${name}.png`) })

/** A stubbed cloud whose state the calls change. */
async function cloud(page: Page, start: any, opts: { connect?: string; needsFolder?: boolean; here?: boolean } = {}) {
  // The session a continue "makes" does not exist on the test server, and its tab outlives the test. Listed before the reload that reopens it.
  test.info().annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const calls: Call[] = []
  let st = start
  await stubApi(page, /^\/api\/apps\/cloudsync(\/|$)/, ({ method, path, body }) => {
    const p = path.slice('/api/apps/cloudsync'.length)
    if (method !== 'GET') calls.push({ method, path: p, body })
    if (p === '' && method === 'PUT') st = { ...st, ...(body.sessions === undefined ? {} : { sessions: { ...st.sessions, on: body.sessions } }) }
    if (p === '/connect') { if (opts.connect) return { status: 400, json: { error: opts.connect } }; st = on() }
    if (p === '/disconnect' || p === '/erase') st = off
    if (p.startsWith('/devices/')) st = { ...st, devices: st.devices.filter((d: any) => d.id !== p.slice(9)) }
    if (p === '/sessions') return { json: [{ ...session, here: !!opts.here }] }
    if (p === '/sessions/far1') return { json: { ...detail, here: !!opts.here } }
    if (p === '/sessions/far1/continue') return opts.needsFolder && !body.path ? { status: 409, json: { error: 'No project here matches website.', needsFolder: true, project: 'website' } } : { json: { sessionId: 'new1' } }
    if (p === '/backups') return { json: [{ repo: 'other1', mine: false, bytes: 5_200_000, snapshots: [{ id: 's1', at: now - 86_400_000 }] }, { repo: 'mine', mine: true, bytes: 100, snapshots: [] }] }
    if (p === '/backups/other1/download') return { json: { files: 42 } }
    return { json: st }
  })
  await page.reload() // the stub is in place from the next load
  await page.locator('.rail').waitFor()
  return calls
}

async function openPage(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  const sec = page.getByRole('region', { name: 'Tabs Cloud', exact: true })
  await expect(sec.locator('.set-row, .tc-step').first()).toBeVisible() // the loading card is a different element
  await sec.scrollIntoViewIfNeeded()
  return sec
}

test('the real server answers: the page shows its setup command', async ({ page }) => {
  const sec = await openPage(page)
  await expect(sec.getByRole('textbox', { name: 'Setup command' })).toHaveValue(/@boathouse\/cloud run setup/)
  await expect(sec.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled()
})

test('not connected: three steps, and a refused connect shows why in place', async ({ page }, info) => {
  const calls = await cloud(page, off, { connect: 'That passphrase does not match the one this cloud was set up with.' })
  const sec = await openPage(page)
  await expect(sec.getByRole('textbox', { name: 'Setup command' })).toHaveValue(COMMAND)
  await expect(sec.getByRole('button', { name: 'Copy', exact: true })).toBeVisible()
  await expect(sec.getByText('If you lose it, it cannot be recovered.')).toBeVisible()
  const connect = sec.getByRole('button', { name: 'Connect', exact: true })
  await sec.getByRole('textbox', { name: 'Paste the address it prints' }).fill('https://tabs-cloud.example.workers.dev')
  await sec.getByLabel('Passphrase (8+ characters)').fill('correct horse battery')
  await sec.getByLabel('Passphrase again').fill('correct horse')
  await expect(sec.getByText('Does not match')).toBeVisible()
  await expect(connect).toBeDisabled()
  await sec.getByLabel('Passphrase again').fill('correct horse battery')
  await connect.click()
  await expect(sec.getByRole('alert')).toContainText('does not match the one this cloud')
  expect(calls[0]!.body).toEqual({ url: 'https://tabs-cloud.example.workers.dev', accountId: 'g1', passphrase: 'correct horse battery' })
  await sec.evaluate((e) => e.scrollIntoView())
  await shot(page, info, 'setup')
})

test('no Google account: points to Google in Settings', async ({ page }) => {
  await cloud(page, { ...off, accounts: [] })
  const sec = await openPage(page)
  await expect(sec.getByText('Connect a Google account in Settings > Connections > Google Workspace first.')).toBeVisible()
  await expect(sec.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled()
})

test('connected: switches save at once, a computer is removed, erase asks first', async ({ page }, info) => {
  const calls = await cloud(page, on())
  const sec = await openPage(page)
  await expect(sec.getByText('owner@example.com · tabs-cloud.example.workers.dev')).toBeVisible()
  await expect(sec.getByText('1.2 MB of 400 MB')).toBeVisible()
  await expect(sec.getByText('Backups must be on, with a passphrase.')).toBeVisible()
  await expect(sec.getByRole('switch', { name: 'Copy backups' })).toBeDisabled()
  await shot(page, info, 'connected')
  await sec.getByRole('switch', { name: 'Sync coding sessions' }).click()
  await expect(sec.getByRole('switch', { name: 'Sync coding sessions' })).not.toBeChecked()
  expect(calls.at(-1)).toEqual({ method: 'PUT', path: '', body: { sessions: false } })
  await sec.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(() => calls.at(-1)?.path).toBe('/sync')

  const computers = page.getByRole('region', { name: 'Computers', exact: true })
  await expect(computers.getByText('This computer')).toBeVisible()
  await expect(computers.getByRole('button', { name: /^Remove/ })).toHaveCount(1)
  await computers.getByRole('button', { name: 'Remove Travel laptop' }).click()
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: 'Remove Travel laptop?' }).getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(computers.getByTestId('tc-device')).toHaveCount(1)

  const backups = page.getByRole('region', { name: 'Backups from other computers' })
  await backups.getByRole('button', { name: 'Download' }).click()
  await expect(backups.getByRole('status')).toHaveText('Downloaded. You can now restore it from the Backups page.')

  const start = page.getByRole('region', { name: 'Start over' })
  await start.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('This cannot be undone.')
  await shot(page, info, 'erase')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  expect(calls.some((c) => c.path === '/erase')).toBe(false)
  await start.scrollIntoViewIfNeeded()
  await shot(page, info, 'connected-end')
  await start.getByRole('button', { name: 'Delete', exact: true }).click()
  await confirm.getByRole('button', { name: 'Delete everything' }).click()
  await expect(sec.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
  expect(calls.at(-1)).toEqual({ method: 'POST', path: '/erase', body: { confirm: true } })
})

async function openSheet(page: Page) {
  const panel = await openSessions(page)
  const toggle = panel.getByTestId('tc-others-toggle')
  await expect(toggle).toHaveText('On your other computers · 1')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel.getByTestId('tc-other')).toHaveCount(0)
  await toggle.click()
  await expect(panel.getByTestId('tc-other')).toContainText('website · Travel laptop')
  await panel.getByTestId('tc-other').click()
  const sheet = page.getByRole('dialog', { name: session.title })
  await expect(sheet.getByTestId('tc-lines')).toContainText('The redirect drops the query string.')
  return sheet
}

test('Sessions panel: a session from another computer continues here', async ({ page }, info) => {
  const calls = await cloud(page, on())
  const sheet = await openSheet(page)
  await shot(page, info, 'sheet')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await page.getByTestId('tc-others').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('sessions-panel').locator('.skeleton')).toHaveCount(0, { timeout: 20_000 }) // this computer's own list is in too
  await shot(page, info, 'group')
  await page.getByTestId('tc-other').click()
  await sheet.getByRole('button', { name: 'Continue here' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.top-rail .bs-tab.on').filter({ hasText: session.title })).toHaveCount(1)
  expect(calls.at(-1)).toEqual({ method: 'POST', path: '/sessions/far1/continue', body: {} })
})

test('Sessions panel: asks for the folder when no project matches', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // the session it opens is a stub this server does not have
  const calls = await cloud(page, on(), { needsFolder: true })
  // First the dialog is closed without a choice, then a folder is picked.
  await env.app.evaluate(({ dialog }) => { dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never })
  const sheet = await openSheet(page)
  await sheet.getByRole('button', { name: 'Continue here' }).click()
  await expect(sheet.getByText('No project here matches website. Choose its folder on this computer.')).toBeVisible()
  await shot(page, info, 'folder')
  await env.app.evaluate(({ dialog }) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: ['/tmp/website'] })) as never })
  await sheet.getByRole('button', { name: 'Choose folder' }).click()
  await expect(sheet).toHaveCount(0)
  expect(calls.at(-1)).toEqual({ method: 'POST', path: '/sessions/far1/continue', body: { path: '/tmp/website' } })
})

test('Sessions panel: one already continued here says Open', async ({ page }) => {
  await cloud(page, on(), { here: true })
  const sheet = await openSheet(page)
  await expect(sheet.getByRole('button', { name: 'Open', exact: true })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Continue here' })).toHaveCount(0)
})
