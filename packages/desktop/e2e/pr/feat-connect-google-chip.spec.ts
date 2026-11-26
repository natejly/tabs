import http from 'node:http'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'

// "Connect Google to Tabs" chip: shown on a Google page when the owner's web session holds a Google sign-in and no account is connected; opens the Google connect flow.
// A 127.0.0.1 server stands in for a Google page (isGooglePage treats loopback as Google); the SID cookie is set in the owner's web partition. No real site.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Google</title><body><h1>Signed in page</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

const setSid = (env: { app: import('@playwright/test').ElectronApplication }, on: boolean) => env.app.evaluate(async ({ session }, on) => {
  const c = session.fromPartition('persist:boathouse-web').cookies
  if (on) await c.set({ url: 'https://www.google.com', name: 'SID', value: 'fixture', domain: '.google.com', secure: true, expirationDate: Math.floor(Date.now() / 1000) + 86_400 })
  else await c.remove('https://www.google.com', 'SID')
}, on)
async function newOwnerTab(page: Page, url: string) {
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, url)
  await expect(page.locator('.web-view').last()).toBeVisible()
}

test('Connect Google chip: only with a Google sign-in and no account; opens the connect flow; Not now hides it', async ({ page, env }) => {
  test.setTimeout(120_000)
  const chip = page.getByRole('region', { name: 'Connect Google' })
  let accounts: unknown[] = []
  await page.route('**/api/apps/google/accounts', (r) => r.fulfill({ json: accounts }))
  try {
    await setSid(env, false)
    await page.evaluate(() => localStorage.removeItem('boathouse.offerOff'))
    // Google's sign-in page, not signed in: the Chrome offer; Not now is remembered per site (a new tab stays quiet)
    const offer = page.getByRole('region', { name: 'Sign in' })
    await newOwnerTab(page, `${base}/v3/signin/identifier`)
    await expect(offer).toContainText('Stuck at a passkey?')
    await offer.getByRole('button', { name: 'Not now' }).click()
    await expect(offer).toHaveCount(0)
    await newOwnerTab(page, `${base}/v3/signin/identifier?x=1`)
    await page.waitForTimeout(1500)
    await expect(offer).toHaveCount(0)
    await newOwnerTab(page, `${base}/`)
    await expect(page.locator('.web-load.on')).toHaveCount(0)
    await expect(chip).toHaveCount(0) // not signed in to Google

    await setSid(env, true)
    await newOwnerTab(page, `${base}/a`)
    await expect(chip).toContainText('Connect Google to Tabs')
    await chip.getByRole('button', { name: 'Not now' }).click()
    await expect(chip).toHaveCount(0)
    await page.evaluate(() => localStorage.removeItem('boathouse.offerOff'))

    accounts = [{ id: 'g1', email: 'me@example.com', color: '#fff', invalid: false, connectedAt: 1 }]
    await newOwnerTab(page, `${base}/b`)
    await expect(page.locator('.web-view').last()).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(chip).toContainText('Connect another Google account') // an account is connected: the chip offers another
    await chip.getByRole('button', { name: 'Not now' }).click()
    await page.evaluate(() => localStorage.removeItem('boathouse.offerOff'))

    accounts = []
    await newOwnerTab(page, `${base}/c`)
    await chip.getByRole('button', { name: 'Connect Google to Tabs' }).click()
    await expect(page.getByText('Google Workspace').first()).toBeVisible() // Settings, Apps: the existing connect flow's page
  } finally { await setSid(env, false) }
})
