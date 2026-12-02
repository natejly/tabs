import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gotoUrl } from '../stage'

// fix/browser-popups: OAuth-style popups work in an owner Browser tab. A click opens a real child window in the tab's session (cookie shared, window.opener, postMessage, window.close);
// a popup with no click behind it is blocked with a "Popup blocked" chip (Allow once, Always allow); target=_blank is a tab. Real clicks go in through the guest's sendInputEvent.
let srv: Server, port = 0
const PAGE = `<!doctype html><title>Opener</title><body style="margin:0;font:16px sans-serif"><script>
document.cookie='sess=opener-login; path=/'
window.__msgs=[]; addEventListener('message',e=>{window.__msgs.push(e.data)})
</script>
<button id="auth" onclick="window.__w=window.open('/oauth','auth','width=480,height=520')" style="position:fixed;left:10px;top:10px;width:300px;height:40px">Sign in with Provider</button>
<a id="blank" href="/t?n=blank" target="_blank" style="position:fixed;left:10px;top:70px;width:300px;height:40px;display:block;background:#ddf">blank</a>
</body>`
const Y = { auth: 30, blank: 90 }

test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    res.setHeader('content-type', 'text/html')
    if (u.pathname === '/oauth') return res.end(`<title>Provider</title>consent<script>
      opener&&opener.postMessage({token:'tok-123',cookie:document.cookie,hasOpener:!!opener},'*')
      if(!location.search.includes('keep')) setTimeout(()=>window.close(),150)</script>`)
    res.end(u.pathname === '/t' ? `<title>T ${u.searchParams.get('n')}</title>page` : u.pathname === '/spam' ? '<title>Spam</title>spam' : PAGE)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('popups: OAuth popup posts back and closes, unsolicited popups are blocked until allowed, target=_blank is a tab', async ({ page, env }) => {
  test.setTimeout(180_000)
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+t')
  await gotoUrl(page, `${B}/?k=src`)
  const src = await env.app.evaluate(async ({ webContents }) => { for (let i = 0; i < 80; i++) { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && !x.isDestroyed() && x.getURL().includes('k=src')); if (w) return w.id; await new Promise((r) => setTimeout(r, 250)) } return 0 })
  expect(src).toBeGreaterThan(0)
  const click = (y: number) => env.app.evaluate(({ webContents }, a) => {
    const w = webContents.fromId(a.id)!, e = { x: 40, y: a.y, button: 'left', clickCount: 1 } as never
    w.sendInputEvent({ type: 'mouseMove', x: 40, y: a.y } as never); w.sendInputEvent({ type: 'mouseDown', ...(e as object) } as never); w.sendInputEvent({ type: 'mouseUp', ...(e as object) } as never)
  }, { id: src, y })
  const run = (code: string) => env.app.evaluate(({ webContents }, a) => webContents.fromId(a.id)!.executeJavaScript(a.code), { id: src, code }) // no user gesture
  const popups = () => env.app.evaluate(({ webContents, BrowserWindow }) => webContents.getAllWebContents().filter((x) => x.getType() !== 'webview' && !x.isDestroyed() && x.getURL().includes('/oauth')).map((x) => ({ url: x.getURL(), parent: !!BrowserWindow.fromWebContents(x)?.getParentWindow() })))
  const tabs = page.locator('.bs-tab[data-kind="web"]')
  await expect(tabs).toHaveCount(1)
  await expect.poll(() => run('document.cookie')).toContain('sess=opener-login')

  // 1. A click opens the OAuth popup: it shares the opener's cookie, has window.opener, posts back, and closes itself.
  await click(Y.auth)
  await page.waitForTimeout(2500)
  await expect.poll(() => run('window.__msgs.length'), { timeout: 15_000 }).toBeGreaterThan(0)
  expect(await run('window.__msgs[0]')).toEqual({ token: 'tok-123', cookie: 'sess=opener-login', hasOpener: true })
  await expect.poll(async () => (await popups()).length, { timeout: 10_000 }).toBe(0) // window.close() worked
  await expect(tabs).toHaveCount(1)

  // 2. A popup with no click behind it (the last one is over five seconds old) is blocked, and the chip appears in the toolbar.
  await page.waitForTimeout(5500)
  expect(await run(`(()=>{const w=window.open('/spam','x','width=300,height=300');return w===null?'null':'window'})()`)).toBe('null')
  const chip = page.locator('.wtb-popup')
  await expect(chip).toBeVisible()
  await expect(chip).toContainText('Popup blocked')
  await expect(tabs).toHaveCount(1)
  // Allow this one: it opens as a tab.
  await chip.click()
  await page.getByRole('menuitem', { name: 'Allow this popup' }).click()
  await expect(tabs).toHaveCount(2)
  await expect(chip).toHaveCount(0)
  await page.locator('.bs-tab[data-kind="web"]').first().click()

  // 3. Always allow: the next unsolicited popup opens as a real window.
  expect(await run(`(()=>{const w=window.open('/spam','x','width=300,height=300');return w===null?'null':'window'})()`)).toBe('null')
  await expect(chip).toBeVisible()
  await chip.click()
  await page.getByRole('menuitem', { name: /Always allow popups from/ }).click()
  await expect(chip).toHaveCount(0)
  expect(await run(`(()=>{const w=window.open('/oauth?keep','y','width=300,height=300');return w===null?'null':'window'})()`)).toBe('window')
  await expect.poll(async () => (await popups()).length, { timeout: 10_000 }).toBe(1)
  const p = (await popups())[0]!
  expect(p.parent).toBe(true)
  const strip = await env.app.evaluate(async ({ webContents }) => {
    const s = webContents.getAllWebContents().find((x) => !x.isDestroyed() && x.getURL().startsWith('data:text/html'))
    return s ? await s.executeJavaScript(`document.getElementById('t')&&document.getElementById('t').textContent`) : null
  })
  expect(strip).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)

  // 4. target=_blank is a plain tab.
  await env.app.evaluate(({ webContents }) => { for (const x of webContents.getAllWebContents()) if (x.getType() !== 'webview' && !x.isDestroyed() && x.getURL().includes('/oauth')) x.close() })
  const before = await tabs.count()
  await click(Y.blank)
  await expect(tabs).toHaveCount(before + 1)
})
