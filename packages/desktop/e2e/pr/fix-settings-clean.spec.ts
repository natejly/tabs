import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { devOn } from '../devMode'
import { openSettingsPage } from '../settingsNav'

// Settings cleanup: keyboard-driven search, failed saves, Codex page without Dev mode, and the Notifications switch really stopping the phone push.
test.beforeEach(async ({}, info) => { test.skip(info.project.name !== 'large-dark', 'one project is enough') })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('search is a keyboard combobox: Down moves to the second result and Enter opens that one', async ({ page }) => {
  await openSettingsPage(page, 'general')
  const box = page.getByRole('combobox', { name: 'Search settings' })
  await box.fill('daily limit')
  const opts = page.getByRole('listbox', { name: 'Settings results' }).getByRole('option')
  await expect(opts.nth(1)).toBeVisible() // at least two results
  await expect(box).toHaveAttribute('aria-expanded', 'true')
  const second = (await opts.nth(1).getAttribute('data-hit'))!
  expect(second).not.toBe(await opts.nth(0).getAttribute('data-hit'))
  await expect(opts.nth(0)).toHaveAttribute('aria-selected', 'true')
  await box.press('ArrowDown')
  await expect(opts.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(box).toHaveAttribute('aria-activedescendant', (await opts.nth(1).getAttribute('id'))!)
  await box.press('Enter')
  await expect(page.locator('.set-nav [role=tab][aria-selected=true]')).toHaveAccessibleName('Models')
  await expect(page.locator(`.settings-page [data-setting="${second}"]`)).toHaveClass(/set-hit/)
  // Escape closes the list; a click outside does too
  await box.fill('daily limit')
  await expect(opts.first()).toBeVisible()
  await box.press('Escape')
  await expect(opts).toHaveCount(0)
  await box.fill('')
  await box.fill('daily limit')
  await expect(opts.first()).toBeVisible()
  await page.locator('.settings-body').click({ position: { x: 5, y: 400 } })
  await expect(opts).toHaveCount(0)
})

test('a failed save shows the error and the control goes back', async ({ page }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: '500' }) // the stubbed failure is logged by the browser
  await openSettingsPage(page, 'general')
  const right = page.getByRole('radio', { name: 'Right', exact: true })
  await expect(right).toHaveAttribute('aria-checked', 'true')
  await page.route('**/api/settings', (route) => route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk is full' }) }) : route.continue())
  await page.getByRole('radio', { name: 'Left', exact: true }).click()
  await expect(page.locator('.settings-page').getByText(/disk is full/)).toBeVisible()
  await expect(right).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('radio', { name: 'Left', exact: true })).toHaveAttribute('aria-checked', 'false')
  await page.unroute('**/api/settings')
})

test('the Codex page keeps the coding config behind Dev mode, and its limits use the server bounds', async ({ page }) => {
  await openSettingsPage(page, 'connections')
  await page.locator('.app-card', { hasText: 'Codex' }).first().click()
  await expect(page.getByRole('region', { name: 'Codex status' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Repos', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Max concurrent sessions')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Use Codex for new coding sessions' })).toHaveCount(0)
  await devOn(page)
  const max = page.getByLabel('Max concurrent sessions')
  await expect(max).toBeVisible()
  await expect(max).toHaveValue('4') // the server's default, not the old hard-coded 3
  await expect(max).toHaveAttribute('min', '1')
  await expect(max).toHaveAttribute('max', '20')
  await expect(max).toHaveAttribute('step', '1')
})

test('Notifications off means no phone push, on sends it', async ({ page, env }) => {
  const seen: string[] = []
  const sink: Server = createServer((req, res) => { seen.push(`${req.method} ${req.url}`); req.resume().on('end', () => res.end('ok')) })
  await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r))
  try {
    const port = (sink.address() as AddressInfo).port
    await call(env, 'PUT', '/api/apps/notify', { topic: 'e2e-topic-1234', server: `http://localhost:${port}` })
    await openSettingsPage(page, 'connections')
    const sw = page.getByRole('switch', { name: 'Notifications', exact: true })
    await expect(sw).toBeChecked()
    await sw.click()
    await expect(sw).not.toBeChecked()
    await expect.poll(async () => (await call(env, 'GET', '/api/settings')).budget.ntfy).toBe(false)
    expect((await call(env, 'POST', '/api/apps/notify/test')).result).toBe('off')
    expect(seen).toEqual([])
    await sw.click()
    await expect.poll(async () => (await call(env, 'GET', '/api/settings')).budget.ntfy).toBe(true)
    expect((await call(env, 'POST', '/api/apps/notify/test')).result).toBe('sent')
    expect(seen).toEqual(['POST /e2e-topic-1234'])
  } finally { sink.close() }
})
