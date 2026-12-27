import { createRequire } from 'node:module'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import jsQR from 'jsqr'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Pairing from the owner's side: the QR code on screen is read back like a camera would and redeemed against this worker's throwaway server. Tailscale and native dialogs are stubs: never the owner's tailnet.
const { PNG } = createRequire(createRequire(import.meta.url).resolve('qrcode'))('pngjs') as { PNG: { sync: { read(b: Buffer): { width: number; height: number; data: Buffer } } } }

type G = { kept?: Map<string, unknown>; calls?: Record<string, unknown[]>; box?: unknown; asked?: unknown[] }
/** Replaces main's answer on a channel; `value` null keeps recording but answers null. */
const fake = (app: ElectronApplication, channel: string, value: unknown) => app.evaluate(({ ipcMain }, [ch, v]) => {
  const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers, kept = (g.kept ??= new Map())
  if (!kept.has(ch as string)) kept.set(ch as string, all.get(ch as string))
  g.calls = { ...g.calls, [ch as string]: [] }
  all.set(ch as string, (_e: unknown, arg: unknown) => { g.calls![ch as string]!.push(arg); return v })
}, [channel, value] as const)
const calls = (app: ElectronApplication, channel: string) => app.evaluate((_, ch) => (globalThis as unknown as G).calls?.[ch] ?? [], channel)
/** Add a phone's bundle, minted for real on the throwaway server (the real one needs a tailnet address to put in the code). */
const mintHere = (app: ElectronApplication, url: string, token: string) => app.evaluate(({ ipcMain }, [base, tok]) => {
  const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers, kept = (g.kept ??= new Map())
  if (!kept.has('desktop:mintJoinBundle')) kept.set('desktop:mintJoinBundle', all.get('desktop:mintJoinBundle'))
  all.set('desktop:mintJoinBundle', async () => {
    const at = 'http://mac.tail1234.ts.net:4000'
    const j = await (await fetch(`${base}/api/devices/pair/start`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: at, grant: 'owner', secrets: false, label: 'Test phone', phone: true }) })).json() as { code: string; expiresAt: number }
    const n = Buffer.from(JSON.stringify([{ name: 'My computer', url: at, code: j.code }])).toString('base64url')
    return { link: `boathouse://join?v=1&n=${n}`, expiresAt: j.expiresAt, included: [{ name: 'My computer', url: at }], skipped: [] }
  })
}, [url, token] as const)
test.afterEach(async ({ env, page }) => {
  await env.app.evaluate(({ ipcMain, dialog }) => {
    const g = globalThis as unknown as G, all = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers
    for (const [ch, h] of g.kept ?? []) all.set(ch, h)
    if (g.box) (dialog as unknown as { showMessageBox: unknown }).showMessageBox = g.box
    g.kept = undefined; g.box = undefined
  })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/** What a camera pointed at this part of the screen reads, theme and all. */
async function scan(el: Locator): Promise<string | undefined> {
  const p = PNG.sync.read(await el.screenshot())
  return jsQR(new Uint8ClampedArray(p.data), p.width, p.height, { inversionAttempts: 'dontInvert' })?.data
}
const codeIn = (link: string) => (JSON.parse(Buffer.from(new URL(link).searchParams.get('n')!, 'base64url').toString()) as { url: string; code: string }[])[0]!
/** What the iPhone app sends. */
const redeem = (url: string, code: string) => fetch(`${url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'iPhone', platform: 'ios' }) })
const addPhone = async (page: Page) => {
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Add a phone' }).click()
  return page.getByRole('dialog', { name: 'Add a phone' })
}

test('Add a phone: the QR code on screen scans, pairs a phone, and the dialog says so', async ({ page, env, theme, size }) => {
  await mintHere(env.app, env.url, env.token)
  const dlg = await addPhone(page)
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  await expect(dlg.getByText('Waiting for your phone…')).toBeVisible()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-qr.png`) })
  const link = await scan(dlg)
  expect(link).toMatch(/^boathouse:\/\/join\?v=1&n=/)
  const node = codeIn(link!)
  expect(node.url).toBe('http://mac.tail1234.ts.net:4000') // a name an iPhone accepts, never loopback

  expect((await redeem(env.url, node.code)).status).toBe(200)
  await expect(dlg.getByText(/^Test phone is paired/)).toBeVisible()
  await expect(dlg.getByRole('img')).toHaveCount(0) // the used code is gone
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-paired.png`) })

  await dlg.getByRole('button', { name: 'Add another phone' }).click()
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  const next = codeIn((await scan(dlg))!)
  expect(next.code).not.toBe(node.code)
  await dlg.getByRole('button', { name: 'Close' }).last().click()
})

test('Add a phone: a code to type takes the QR code\'s place, because it ends it', async ({ page, env }) => {
  await mintHere(env.app, env.url, env.token)
  await fake(env.app, 'desktop:tailscaleStatus', { installed: true, connected: true, funnel: false })
  await page.route(/\/api\/bind$/, (r) => r.fulfill({ json: { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' } }))
  const dlg = await addPhone(page)
  await expect(dlg.getByRole('img', { name: 'Join QR code' })).toBeVisible()
  const scanned = codeIn((await scan(dlg))!)
  await expect(dlg.getByRole('button', { name: 'Enter a code instead' })).toBeInViewport({ ratio: 1 }) // not below the fold of a 600px window
  await dlg.getByRole('button', { name: 'Enter a code instead' }).click()
  const code = dlg.getByText(/^\d{6}$/)
  await expect(code).toBeVisible() // no second button to press
  await expect(dlg.getByRole('img')).toHaveCount(0)
  await expect(dlg.getByText(/limited access to this server/)).toBeVisible()
  expect((await redeem(env.url, scanned.code)).status).toBe(400) // the QR code's own code is over: it must not be on screen
  expect((await redeem(env.url, (await code.textContent())!)).status).toBe(200)
  await expect(dlg.getByText(/^iPhone is paired/)).toBeVisible()
  await dlg.getByRole('button', { name: 'Done' }).click()
})

test('Pair another computer: one box takes the link, the terminal command or an address', async ({ page, env, theme, size }) => {
  await fake(env.app, 'desktop:joinNodes', { ok: true, results: [{ name: 'studio', url: 'http://100.64.0.6:4000', ok: true, backendId: 'b1' }] })
  await fake(env.app, 'desktop:pairBack', 'both')
  await fake(env.app, 'desktop:pairWithHome', { ok: false, error: 'That code expired. Get a new code on the computer that runs the server.' })
  await openSettingsPage(page, 'backends')
  await page.getByRole('button', { name: 'Pair another computer' }).click()
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  const box = dlg.getByLabel('Its address or link'), code = dlg.getByLabel('Pairing code')

  await box.fill('boathouse-daemon join http://100.64.0.6:4000 12345678')
  await expect(box).toHaveValue('http://100.64.0.6:4000')
  await expect(code).toHaveValue('12345678')
  await code.fill('9221 3017')
  await expect(code).toHaveValue('92213017')
  await code.press('Enter')
  await expect(dlg.getByText('That code expired. Get a new code')).toBeVisible()
  expect(await calls(env.app, 'desktop:pairWithHome')).toEqual([{ url: 'http://100.64.0.6:4000', code: '92213017' }])

  await box.fill('boathouse://join?v=1&n=abc')
  await expect(code).toHaveCount(0) // the link has its own
  await dlg.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(dlg.getByText('Joined')).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Join', exact: true })).toBeDisabled() // its code is used up
  expect(await calls(env.app, 'desktop:joinNodes')).toEqual(['boathouse://join?v=1&n=abc'])
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-joined.png`) })
  await dlg.getByRole('button', { name: 'Pair both ways with studio' }).click()
  await expect(dlg.getByText('studio and this computer can now use each other.')).toBeVisible()
  expect(await calls(env.app, 'desktop:pairBack')).toEqual(['b1'])
  await page.keyboard.press('Escape')
})

test('a pair link from outside opens the form with its address, never its code', async ({ page, env }) => {
  await env.app.evaluate(({ dialog }) => {
    const g = globalThis as unknown as G; g.box = dialog.showMessageBox; g.asked = []
    ;(dialog as unknown as { showMessageBox: unknown }).showMessageBox = async (...a: unknown[]) => { g.asked!.push(a.at(-1)); return { response: 0, checkboxChecked: false } }
  })
  const open = () => env.app.evaluate(({ app }) => { (app.emit as (...a: unknown[]) => void)('open-url', { preventDefault() {} }, 'boathouse://pair?url=http%3A%2F%2F100.64.0.6%3A4000&code=123456') })
  const dlg = page.getByRole('dialog', { name: 'Pair another computer' })
  await open()
  await expect(dlg.getByLabel('Its address or link')).toHaveValue('http://100.64.0.6:4000')
  await expect(dlg.getByLabel('Pairing code')).toHaveValue('')
  await expect(dlg.getByLabel('Pairing code')).toBeFocused()
  await dlg.getByRole('button', { name: 'Close' }).first().click()
  await open() // the page is open already this time
  await expect(dlg.getByLabel('Its address or link')).toHaveValue('http://100.64.0.6:4000')
  expect(JSON.stringify(await env.app.evaluate(() => (globalThis as unknown as G).asked))).not.toContain('123456')
  await page.keyboard.press('Escape')
})

test('a session link from another computer: says which computer could not be asked, then that it is not here, on a Bot that exists', async ({ page, env, theme, size }) => {
  // In the page, not a route: a failed response on the wire is a console error, which fails every spec. The server's own answers: claude-code/peers.route.test.ts.
  await page.evaluate(() => {
    const w = window as unknown as { __away: boolean }, orig = window.fetch.bind(window)
    w.__away = true
    window.fetch = async (input, init) => {
      const at = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (!at.startsWith('/api/claude-code/sessions/elsewhere1')) return orig(input, init)
      return w.__away ? Response.json({ error: 'peer_offline', message: 'This session is not on this server. It may be on a linked computer that could not be asked: Studio is not reachable.' }, { status: 502 }) : Response.json({ error: 'No such session' }, { status: 404 })
    }
  })
  await env.app.evaluate(({ app }) => { (app.emit as (...a: unknown[]) => void)('open-url', { preventDefault() {} }, 'boathouse://thread/bot-of-another-server/elsewhere1') })
  await expect(page.getByText(/Studio is not reachable/).first()).toBeVisible()
  await expect(page.getByLabel('Message').first()).toBeAttached() // the chat behind it is a real Bot's, not an empty one
  await page.evaluate(() => { (window as unknown as { __away: boolean }).__away = false }) // Studio is back and does not have it either
  await page.getByRole('button', { name: /Retry|Try again/ }).first().click()
  await expect(page.getByText('This session is not here')).toBeVisible()
  await expect(page.getByText(/pair the two computers in Settings > Serving/)).toBeVisible()
  await page.screenshot({ path: shotPath('easier-pairing', `${size.width}-${theme}-session-gone.png`) })
  await page.reload() // drops the fetch stub
})
