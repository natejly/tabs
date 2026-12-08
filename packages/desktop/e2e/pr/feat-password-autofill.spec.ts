import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'

// Autofill for the owner's Browser tab, against a local login page and FIXTURE logins (held in memory through the BOATHOUSE_E2E seam: no Chrome, no Keychain, no real site).
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const PW = 'fixture-pw-7731'
const FORM = '<form><input id="u" type="text" placeholder="Email"><br><input id="p" type="password" placeholder="Password"></form>'
// An invisible username and password placed before the real ones: a phishing page's honeypot.
const HONEY = '<input id="hu" type="text" style="position:absolute;left:-9999px"><input id="hp" type="password" style="opacity:0;width:1px;height:1px"><input id="hq" type="password" style="display:none">'
let srv: http.Server, port = 0
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    const p = (req.url ?? '/').split('?')[0]
    res.end(p === '/login' ? `<title>Sign in</title><body style="font:16px sans-serif;padding:24px">${HONEY}${FORM}`
      : p === '/framed' ? `<title>Framed</title><body style="padding:24px"><h1>Framed</h1><iframe id="f" style="width:420px;height:160px" src="http://localhost:${port}/login"></iframe>`
      : '<title>Home</title><body style="padding:24px"><h1>Home</h1>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const origin = (host: string) => `http://${host}:${port}`
test('autofill: one account fills, several pick, and nothing fills in a handed tab, a cross-origin frame, a honeypot or a sensitive site', async ({ page, env }) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`${origin('127.0.0.1')}/home`); await f.press('Enter')
  await expect(page.locator('.web-view')).toBeVisible()
  const seed = (l: { origin: string; username: string; secret: string }[]) => page.evaluate((x) => (window as any).desktop.chromeOwner.autofill.e2eSeed(x), l)
  const guest = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.id)
  const go = (u: string) => env.app.evaluate(({ webContents }, x) => { void webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.loadURL(x) }, u)
  const read = (js: string) => env.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.executeJavaScript(c), js)
  const fields = () => read(`({ u: document.querySelector('#u').value, p: document.querySelector('#p').value, hu: document.querySelector('#hu').value, hp: document.querySelector('#hp').value, hq: document.querySelector('#hq').value })`) as Promise<Record<string, string>>
  const still = (ms = 2800) => new Promise((r) => setTimeout(r, ms)) // autofill retries for about two seconds; "nothing happened" has to outlast that
  const menu = page.getByRole('menu')

  // 1. One saved account for this exact origin: filled on load, the honeypot untouched
  await seed([{ origin: origin('127.0.0.1'), username: 'alice@example.test', secret: PW }, { origin: 'https://example.test', username: 'other', secret: 'x' }])
  await go(`${origin('127.0.0.1')}/login`)
  await expect.poll(fields).toEqual({ u: 'alice@example.test', p: PW, hu: '', hp: '', hq: '' })
  await expect(menu).toHaveCount(0)

  // 2. Several accounts: no fill, the picker shows under the focused field, one click fills it
  await seed([{ origin: origin('localhost'), username: 'alice@example.test', secret: PW }, { origin: origin('localhost'), username: 'bob@example.test', secret: PW + '2' }])
  await go(`${origin('localhost')}/login`)
  await still(1200)
  expect(await fields()).toMatchObject({ u: '', p: '' })
  await read(`document.querySelector('#u').focus()`)
  await expect(menu).toBeVisible()
  await expect(menu).toContainText('alice@example.test'); await expect(menu).toContainText('bob@example.test')
  expect(await menu.textContent()).not.toContain(PW) // site and username only
  await menu.getByText('bob@example.test').click()
  await expect.poll(fields).toMatchObject({ u: 'bob@example.test', p: PW + '2', hu: '', hp: '' })

  // 3. A cross-origin iframe is never filled (the login is saved for localhost; the frame is localhost inside a 127.0.0.1 page, and the top page has no form)
  await seed([{ origin: origin('127.0.0.1'), username: 'alice@example.test', secret: PW }, { origin: origin('localhost'), username: 'alice@example.test', secret: PW }])
  await go(`${origin('127.0.0.1')}/framed`)
  await still()
  const frame = await env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')!.mainFrame.frames[0]!.executeJavaScript(`document.querySelector('#u').value + '|' + document.querySelector('#p').value`))
  expect(frame).toBe('|')

  // 4. A sensitive host (bank.localhost matches the financial-name rule) is click-to-fill: nothing on load, the picker on focus, one click fills
  await seed([{ origin: origin('bank.localhost'), username: 'carol@example.test', secret: PW }])
  await go(`${origin('bank.localhost')}/login`)
  await still()
  expect(await fields()).toMatchObject({ u: '', p: '' })
  await read(`document.querySelector('#p').focus()`)
  await expect(menu).toContainText('carol@example.test')
  await menu.getByText('carol@example.test').click()
  await expect.poll(fields).toMatchObject({ u: 'carol@example.test', p: PW })

  // 5. Handed to a Bot: what was filled is cleared before the Bot can read the page, and a reload gets no fill and no picker
  await seed([{ origin: origin('127.0.0.1'), username: 'alice@example.test', secret: PW }])
  await go(`${origin('127.0.0.1')}/login`)
  await expect.poll(fields).toMatchObject({ p: PW })
  const bots = await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string }[]
  await page.evaluate(([b, g]) => (window as any).desktop.botweb.handTab(b, g), [bots[0]!.id, await guest()] as const)
  await expect.poll(async () => (await fields()).p).toBe('')
  expect(JSON.stringify([await read('document.documentElement.outerHTML'), await read('document.body.innerText')])).not.toContain(PW)
  await go(`${origin('127.0.0.1')}/login`)
  await still()
  expect(await fields()).toMatchObject({ u: '', p: '' })
  await read(`document.querySelector('#u').focus()`)
  await still(1200)
  await expect(menu).toHaveCount(0)
})
