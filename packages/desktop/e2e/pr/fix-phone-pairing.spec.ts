import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

/** Adding a phone needs no https: with the private-network listener on, the QR code and the typed code are both there. Tailscale, the listener and the codes are stubbed (the server's part: devices/mesh.test.ts, main's: join.test.ts). */
test('Add a phone: Turn on access brings up the QR code by itself, and a code to type shows its address', async ({ page, env }) => {
  await env.app.evaluate(({ ipcMain }) => {
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, never> })._invokeHandlers, was = ((globalThis as Record<string, unknown>).__was = {} as Record<string, unknown>)
    const on = (ch: string, f: () => unknown) => { was[ch] = real.get(ch); ipcMain.removeHandler(ch); ipcMain.handle(ch, f) }
    on('desktop:tailscaleStatus', () => ({ installed: true, connected: true, funnel: false, selfDnsName: 'mac.tail1234.ts.net' }))
    on('desktop:tailscaleIp', () => ({ installed: true, ip: '100.64.0.9' }))
    let asked = 0
    on('desktop:mintJoinBundle', () => (asked++ ? { link: 'boathouse://join?v=1&n=x', expiresAt: Date.now() + 300_000, included: [{ name: 'My computer', url: 'http://mac.tail1234.ts.net:4000' }], skipped: [] }
      : { link: '', expiresAt: 0, included: [], skipped: [{ name: 'My computer', reason: 'Only reachable on this computer' }] }))
  })
  let bind: object = { hosts: ['127.0.0.1'] }
  await page.route(/\/api\/bind$/, (r) => { if (r.request().method() === 'PUT') bind = { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' }; return r.fulfill({ json: bind }) })
  await page.route(/\/api\/devices\/pair\/start$/, (r) => { expect(r.request().postDataJSON()).toMatchObject({ phone: true, url: expect.stringMatching(/^http:\/\/100\.64\.0\.9:\d+$/) }); return r.fulfill({ json: { code: '123456', url: 'http://mac.tail1234.ts.net:4000', expiresAt: Date.now() + 300_000, grant: 'device', secrets: false } }) })
  mkdirSync(shotPath('phone-pairing'), { recursive: true })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Serving')
  await page.getByRole('button', { name: 'Add a phone' }).click()
  const dlg = page.getByRole('dialog', { name: 'Add a phone' })
  await expect(dlg.getByText(/Your phone cannot reach this computer yet/)).toBeVisible()
  await page.screenshot({ path: shotPath('phone-pairing', 'off.png') })
  await dlg.getByRole('button', { name: 'Turn on access' }).click()
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  await expect(dlg.getByText('mac.tail1234.ts.net:4000')).toBeVisible()
  await page.screenshot({ path: shotPath('phone-pairing', 'on.png') })
  await dlg.getByRole('button', { name: 'Enter a code instead' }).click()
  await expect(dlg.getByText('123456')).toBeVisible()
  await expect(dlg.getByRole('img')).toHaveCount(0) // the server keeps one live code: the QR code's ended when this one was made
  await expect(dlg.getByText('http://mac.tail1234.ts.net:4000')).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Turn off access' })).toHaveCount(0) // that is the Serving switch, not https
  await page.screenshot({ path: shotPath('phone-pairing', 'code.png') })
  // The app is shared with the next spec in this worker: give it its real answers back.
  await env.app.evaluate(({ ipcMain }) => { for (const [ch, f] of Object.entries((globalThis as unknown as { __was: Record<string, never> }).__was)) { ipcMain.removeHandler(ch); ipcMain.handle(ch, f) } })
  await page.unroute(/\/api\/bind$/); await page.unroute(/\/api\/devices\/pair\/start$/)
})
