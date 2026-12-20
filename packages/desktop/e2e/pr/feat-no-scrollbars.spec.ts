import { expect, test, SHOWN_CHAT } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { dismissAddress, gotoUrl } from '../stage'

// No visible scrollbars in web pages (owner tabs) or the app's own transcript; scrolling still works. Fixture page only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/no-scrollbars'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>Tall</title><body style="margin:0"><div style="height:5000px;background:linear-gradient(#fff,#69c)">tall</div><div id="box" style="position:fixed;top:0;right:0;width:150px;height:100px;overflow:scroll;background:#eee"><div style="height:900px">inner</div></div>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('web page and chat transcript scroll without visible scrollbars', async ({ page, env }) => {
  test.skip(test.info().project.name !== 'large-dark', 'large-dark only')
  mkdirSync(SHOTS, { recursive: true })
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  const wv = page.locator('webview').first()
  await expect(wv).toBeVisible()
  const inGuest = (js: string) => wv.evaluate((el, code) => (el as any).executeJavaScript(code), js)
  await expect.poll(() => inGuest('document.title')).toBe('Tall')
  await new Promise((r) => setTimeout(r, 500)) // dom-ready insertCSS
  await page.screenshot({ path: `${SHOTS}/after-page.png` })
  // overflow:scroll box has a classic scrollbar unless hidden: offsetWidth - clientWidth
  expect(await inGuest('(() => { const b = document.getElementById("box"); return b.offsetWidth - b.clientWidth })()')).toBe(0)
  expect(await inGuest('window.innerWidth - document.documentElement.clientWidth')).toBe(0)
  const y0 = await inGuest('scrollY')
  const bb = (await wv.boundingBox())!
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
  await page.mouse.wheel(0, 600)
  await expect.poll(() => inGuest('scrollY')).toBeGreaterThan(y0 as number)

  // the app's own transcript
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const tr = page.locator(`${SHOWN_CHAT} .transcript`).first()
  await expect(tr).toBeVisible()
  expect(await tr.evaluate((e) => (e as HTMLElement).offsetWidth - (e as HTMLElement).clientWidth)).toBe(0)
  expect(await tr.evaluate((e) => getComputedStyle(e).scrollbarWidth)).toBe('none')
  const canScroll = await tr.evaluate((e) => { e.scrollTop = 0; e.scrollTop = 50; return e.scrollHeight <= e.clientHeight || e.scrollTop > 0 })
  expect(canScroll).toBe(true)
})
