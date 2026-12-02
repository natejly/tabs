import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'

// Autofill in an owner's sign-in popup (main/popups.ts onPopupWindow -> main/chromeOwner.ts), against a local login page and FIXTURE logins (in memory through the BOATHOUSE_E2E seam).
// An owner popup fills like a tab (exact origin, hidden fields skipped, sensitive sites and the Settings toggle respected); a Bot's popup, in the Bot's own session, never does.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const PW = 'fixture-pw-4410'
const HONEY = '<input id="hu" type="text" style="position:absolute;left:-9999px"><input id="hp" type="password" style="opacity:0;width:1px;height:1px">'
let srv: http.Server, port = 0
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    const p = (req.url ?? '/').split('?')[0]
    res.end(p === '/login' ? `<title>Sign in</title><body style="font:16px sans-serif;padding:24px">${HONEY}<form><input id="u" type="text" placeholder="Email"><br><input id="p" type="password" placeholder="Password"></form>`
      : '<title>Opener</title><body><button id="o" onclick="window.open(\'/login\',\'auth\',\'width=420,height=420\')" style="position:fixed;left:10px;top:10px;width:300px;height:40px">Sign in</button>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const origin = (host: string) => `http://${host}:${port}`
test('autofill in popups: an owner popup fills, the toggle and another origin hold it back, a Bot popup never fills', async ({ page, env }) => {
  test.setTimeout(150_000)
  await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`${origin('127.0.0.1')}/opener`); await f.press('Enter')
  await expect(page.locator('.web-view')).toBeVisible()
  const seed = (l: { origin: string; username: string; secret: string }[]) => page.evaluate((x) => (window as any).desktop.chromeOwner.autofill.e2eSeed(x), l)
  const still = (ms = 2800) => new Promise((r) => setTimeout(r, ms))
  const click = (match: string) => env.app.evaluate(({ webContents }, m) => {
    const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && x.getURL().includes(m))!
    for (const t of ['mouseMove', 'mouseDown', 'mouseUp']) w.sendInputEvent({ type: t, x: 40, y: 30, button: 'left', clickCount: 1 } as never)
  }, match)
  const popup = () => env.app.evaluate(async ({ webContents }) => { for (let i = 0; i < 60; i++) { const w = webContents.getAllWebContents().find((x) => x.getType() !== 'webview' && !x.isDestroyed() && x.getURL().includes('/login')); if (w) return w.id; await new Promise((r) => setTimeout(r, 250)) } return 0 })
  const fields = (id: number) => env.app.evaluate(({ webContents }, i) => webContents.fromId(i)!.executeJavaScript(`({ u: document.querySelector('#u').value, p: document.querySelector('#p').value, hu: document.querySelector('#hu').value, hp: document.querySelector('#hp').value })`), id) as Promise<Record<string, string>>
  const closePopup = (id: number) => env.app.evaluate(({ webContents }, i) => { webContents.fromId(i)?.close() }, id)
  const open = async () => { await click('/opener'); const id = await popup(); expect(id).toBeGreaterThan(0); return id }

  // 1. One saved account for the exact origin: the owner's popup is filled, the honeypot untouched
  await seed([{ origin: origin('127.0.0.1'), username: 'alice@example.test', secret: PW }])
  let id = await open()
  await expect.poll(() => fields(id)).toEqual({ u: 'alice@example.test', p: PW, hu: '', hp: '' })
  await closePopup(id)
  await expect.poll(popup.bind(null), { timeout: 3000 }).toBe(0).catch(() => {})

  // 2. The Settings toggle off: nothing is filled
  await page.evaluate(() => (window as any).desktop.chromeOwner.autofill.setEnabled(false))
  await still(1500) // (the first popup's page is gone; the next one is new)
  id = await open(); await still()
  expect(await fields(id)).toMatchObject({ u: '', p: '' })
  await closePopup(id)
  await page.evaluate(() => (window as any).desktop.chromeOwner.autofill.setEnabled(true))

  // 3. A login for another origin never fills (exact origin only)
  await seed([{ origin: origin('localhost'), username: 'alice@example.test', secret: PW }])
  id = await open(); await still()
  expect(await fields(id)).toMatchObject({ u: '', p: '' })
  await closePopup(id)

  // 4. A Bot's popup, in the Bot's own session, is never filled even with a login saved for its exact origin
  await seed([{ origin: origin('127.0.0.1'), username: 'alice@example.test', secret: PW }])
  const bots = await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string }[]
  await page.evaluate(([b, u]) => { const v = document.createElement('webview'); v.setAttribute('partition', `persist:bot-${b}`); v.setAttribute('allowpopups', 'true'); v.setAttribute('src', u); v.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:300px;z-index:99999'; document.body.append(v) }, [bots[0]!.id, `${origin('127.0.0.1')}/opener?k=bot`] as const)
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((x) => x.getType() === 'webview' && x.getURL().includes('k=bot')))).toBe(true)
  await still(800)
  await click('k=bot')
  const bp = await popup()
  expect(bp).toBeGreaterThan(0)
  const inBotSession = await env.app.evaluate(({ webContents, session }, i) => webContents.fromId(i)!.session !== session.fromPartition('persist:boathouse-web'), bp)
  expect(inBotSession).toBe(true)
  await still()
  expect(await fields(bp)).toMatchObject({ u: '', p: '' })
})
