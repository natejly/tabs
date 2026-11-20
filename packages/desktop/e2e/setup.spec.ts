import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { isMainUrl } from './mainWindow'
import { spawnServer } from './serverProc'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const desktopDir = join(here, '..')
const serverDir = join(here, '../../server')

async function freePort(): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const port = 48000 + Math.floor(Math.random() * 990)
    const ok = await new Promise<boolean>((r) => {
      const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true)))
    })
    if (ok) return port
  }
  throw new Error('no free port')
}

async function mainPage(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 120; i++) {
    const w = app.windows().find((p) => p.url() !== '' && p.url() !== 'about:blank' && isMainUrl(p.url()))
    if (w) return w
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('main window did not open')
}
const card = (page: Page, name: string) => page.getByRole('group', { name, exact: true })

test('fresh setup: fail a check, skip, pause, resume from the card, finish', async () => {
  const root = mkdtempSync(join(tmpdir(), 'boathouse-setup-'))
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const data = join(root, 'data')
  const server: ChildProcess = spawnServer(serverDir, { PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_FAKE_PROVIDER: '1', ANTHROPIC_API_KEY: 'sk-ant-fake' })
  let app: ElectronApplication | undefined
  const errors: string[] = []
  try {
    for (let i = 0; ; i++) {
      if (i > 60) throw new Error('server did not start')
      try { if ((await fetch(`${url}/health`)).ok) break } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 500))
    }
    const token = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')).token as string
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
      return r.json() as Promise<any>
    }
    // The step-by-step card is the Dev mode UI (everyday mode shows a single Welcome card).
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ devMode: true }))
    await call('POST', '/api/onboarding/start') // the wizard replaced auto-posting the card; post it explicitly
    app = await electron.launch({
      args: [desktopDir, `--user-data-dir=${join(root, 'user')}`],
      env: { ...process.env, PORT: String(port), BOATHOUSE_DATA_ROOT: data, BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1' },
    })
    const page = await mainPage(app) // not firstWindow(): that is sometimes the Quick panel
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    page.on('pageerror', (e) => errors.push(String(e)))
    const win = await app.browserWindow(page)
    await win.evaluate((b) => { b.setContentSize(1280, 800); b.show() })
    await page.locator('.rail').waitFor()
    const gmail = card(page, 'Connect Gmail')
    await expect(gmail).toBeVisible({ timeout: 20_000 })
    await gmail.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(gmail.getByRole('status')).toContainText('Failed', { timeout: 20_000 })
    await gmail.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(gmail.getByRole('status')).toContainText('Failed')
    await gmail.getByRole('button', { name: 'Skip', exact: true }).click()
    const calendar = card(page, 'Connect Calendar')
    await expect(calendar).toBeVisible()
    await calendar.getByRole('button', { name: 'Skip for now', exact: true }).click()
    const paused = card(page, 'Setup paused')
    await expect(paused.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    await page.reload()
    await page.locator('.rail').waitFor()
    await expect(card(page, 'Setup paused')).toBeVisible()
    await card(page, 'Setup paused').getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(card(page, 'Connect Calendar')).toBeVisible({ timeout: 15_000 })
    await card(page, 'Connect Calendar').getByRole('button', { name: 'Skip', exact: true }).click()
    await expect(card(page, 'Cursor CLI')).toBeVisible()
    await card(page, 'Cursor CLI').getByRole('button', { name: 'Skip', exact: true }).click()
    await expect(card(page, 'Claude CLI')).toBeVisible()
    await card(page, 'Claude CLI').getByRole('button', { name: 'Skip', exact: true }).click()
    const model = card(page, 'Model API key')
    await expect(model).toBeVisible()
    const settings = await call('GET', '/api/settings')
    await call('PUT', '/api/settings', { ...settings, budget: { ...settings.budget, ntfy: false }, approvalModes: { ...settings.approvalModes, outbound: 'needs-approval' } })
    await model.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(model.getByRole('status')).toContainText('Passed', { timeout: 20_000 })
    await model.getByRole('button', { name: 'Continue', exact: true }).click()
    const defaults = card(page, 'Defaults')
    await expect(defaults).toContainText('High autonomy')
    await expect(defaults).toContainText('Notifications')
    await defaults.getByRole('button', { name: 'Use these', exact: true }).click()
    const templates = card(page, 'Starter templates')
    await expect(templates.getByRole('button', { name: 'Coding', exact: true })).toBeVisible()
    await expect(templates.getByRole('button', { name: 'Inbox', exact: true })).toBeVisible()
    await expect(templates.getByRole('button', { name: 'Research', exact: true })).toBeVisible()
    await templates.getByRole('button', { name: 'Skip', exact: true }).click()
    const phone = card(page, 'Phone access (Tailscale)')
    await expect(phone).toBeVisible()
    const skipPhone = phone.getByRole('button', { name: 'Skip', exact: true })
    if (await skipPhone.count()) await skipPhone.click()
    else {
      await phone.getByRole('button', { name: /^Listen on / }).click()
      await phone.getByRole('button', { name: 'Next', exact: true }).click()
    }
    const tasks = card(page, 'Try one of these')
    await expect(tasks).toBeVisible()
    await expect(tasks).not.toContainText(/email|calendar|bug/i)
    await tasks.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.getByText('Setup complete')).toBeVisible()
    const after = await call('GET', '/api/settings')
    expect(after.budget.ntfy).toBe(true)
    expect(after.autonomy).toBe('high')
    expect(after.approvalModes.outbound).toBe('always-allow')
    expect(after.approvalModes.host_shell).toBe('always-allow')
    const ob = await call('GET', '/api/onboarding')
    expect(ob.done).toBe(true)
    await page.reload()
    await page.locator('.rail').waitFor()
    await expect(card(page, 'Connect Gmail')).toHaveCount(0)
    await expect(page.getByText('Setup complete')).toBeVisible()
    expect(errors, 'renderer console errors').toEqual([])
  } finally {
    await app?.close().catch(() => {})
    server.kill()
    rmSync(root, { recursive: true, force: true })
  }
})
