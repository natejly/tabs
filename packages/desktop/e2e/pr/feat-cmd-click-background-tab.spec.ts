import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gotoUrl } from '../stage'

// Chrome's link behaviour in the Browser tab: Cmd/Ctrl-click and middle-click open a NEW tab BEHIND the current one (right after it, and after earlier background tabs opened from it);
// Cmd/Ctrl+Shift-click and a plain target=_blank click open in front; blocked addresses open nothing. Real mouse input goes into the page through the guest's sendInputEvent.
const MAC = process.platform === 'darwin'
const MOD = MAC ? 'meta' : 'control'
let srv: Server, port = 0
const PAGE = `<!doctype html><title>Links</title><body style="margin:0;font:16px sans-serif">
<a id="plain" href="/t?n=plain" style="position:fixed;left:10px;top:10px;width:300px;height:40px;display:block;background:#dfd">plain</a>
<a id="blank" href="/t?n=blank" target="_blank" style="position:fixed;left:10px;top:70px;width:300px;height:40px;display:block;background:#ddf">blank</a>
<button id="wo" onclick="window.open('/t?n=wo')" style="position:fixed;left:10px;top:130px;width:300px;height:40px">window.open</button>
<a id="file" href="file:///etc/hosts" target="_blank" style="position:fixed;left:10px;top:190px;width:300px;height:40px;display:block;background:#fdd">file</a>
</body>`
const Y: Record<string, number> = { plain: 30, blank: 90, wo: 150, file: 210 }

test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    res.setHeader('content-type', 'text/html')
    res.end(u.pathname === '/t' ? `<title>T ${u.searchParams.get('n')}</title>page ${u.searchParams.get('n')}` : PAGE)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('cmd/ctrl-click and middle-click open a background tab after the current one; with shift, in front', async ({ page, env }) => {
  test.setTimeout(180_000)
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+t')
  await gotoUrl(page, `${B}/?k=src`)

  const guestOf = (match: string): Promise<number> => env.app.evaluate(async ({ webContents }, m: string) => { for (let i = 0; i < 80; i++) { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && !x.isDestroyed() && x.getURL().includes(m)); if (w) return w.id; await new Promise((r) => setTimeout(r, 250)) } return 0 }, match)
  const src = await guestOf('k=src')
  expect(src).toBeGreaterThan(0)
  const click = (id: number, y: number, o: { button?: 'left' | 'middle'; mods?: string[] }) => env.app.evaluate(({ webContents }, a) => {
    const w = webContents.fromId(a.id)!
    const e = { x: 40, y: a.y, button: a.button, clickCount: 1, modifiers: a.mods } as never
    w.sendInputEvent({ type: 'mouseMove', x: 40, y: a.y, modifiers: a.mods } as never)
    w.sendInputEvent({ type: 'mouseDown', ...(e as object) } as never)
    w.sendInputEvent({ type: 'mouseUp', ...(e as object) } as never)
  }, { id, y, button: o.button ?? 'left', mods: o.mods ?? [] })

  const tabs = page.locator('.bs-tab[data-kind="web"]')
  const ids = () => tabs.evaluateAll((els) => els.map((e) => e.getAttribute('data-tab-id')!))
  const active = () => page.locator('.bs-tab.on').first().getAttribute('data-tab-id')
  const title = (id: string) => page.locator(`.bs-tab[data-tab-id="${id}"] .bs-title`).textContent()
  const front = async () => { await page.locator(`.bs-tab[data-tab-id="${origin}"] .bs-body`).click() }
  const origin = (await active())!
  const guestUrls = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((x) => x.getType() === 'webview' && !x.isDestroyed()).map((x) => x.getURL()))
  await expect(tabs).toHaveCount(1)

  // 1. Cmd/Ctrl-click a plain link: one more tab, still on the origin tab, the tab sits right after it, and it loads the address.
  await click(src, Y.plain!, { mods: [MOD] })
  await expect(tabs).toHaveCount(2)
  const first = (await ids())[1]!
  expect(await active()).toBe(origin)
  await expect(page.locator(`.bs-tab[data-tab-id="${first}"]`)).toHaveAttribute('data-fresh', 'true') // the subtle sign: lit for a moment
  await expect.poll(guestUrls).toContainEqual(`${B}/t?n=plain`)
  await expect(page.locator(`.bs-tab[data-tab-id="${first}"] .bs-title`)).toHaveText(/T plain/)
  await expect(page.locator(`.bs-tab[data-tab-id="${first}"]`)).not.toHaveAttribute('data-fresh', 'true', { timeout: 4000 })

  // 2. Middle-click a target=_blank link: another background tab, after the first one (Chrome's order), origin still in front.
  await click(src, Y.blank!, { button: 'middle' })
  await expect(tabs).toHaveCount(3)
  expect((await ids())[0]).toBe(origin); expect((await ids())[1]).toBe(first)
  expect(await active()).toBe(origin)
  await expect.poll(guestUrls).toContainEqual(`${B}/t?n=blank`)

  // 3. window.open from a Cmd/Ctrl-clicked button: background too.
  await click(src, Y.wo!, { mods: [MOD] })
  await expect(tabs).toHaveCount(4)
  expect(await active()).toBe(origin)
  await expect.poll(guestUrls).toContainEqual(`${B}/t?n=wo`)
  expect(await tabs.count()).toBe(4)

  // 4. A blocked address (file:) opens nothing, with or without the modifier.
  await click(src, Y.file!, { mods: [MOD] }); await click(src, Y.file!, { button: 'middle' }); await click(src, Y.file!, { mods: [MOD, 'shift'] })
  await page.waitForTimeout(1200)
  await expect(tabs).toHaveCount(4)
  expect(await active()).toBe(origin)

  // 5. Cmd/Ctrl+Shift-click: a new tab in front (right after the origin's earlier background tabs).
  const before = await ids()
  await click(src, Y.plain!, { mods: [MOD, 'shift'] })
  await expect(tabs).toHaveCount(5)
  const now = await ids()
  const added = now.find((x) => !before.includes(x))!
  expect(now.indexOf(added)).toBe(4) // after the origin and its three background tabs
  await expect.poll(active).toBe(added)
  expect(await title(added)).toBeTruthy()

  // 6. A plain click on a target=_blank link keeps its behaviour: a new tab in front.
  await front()
  await expect.poll(active).toBe(origin)
  const b6 = await ids()
  await click(src, Y.blank!, {})
  await expect(tabs).toHaveCount(6)
  const added6 = (await ids()).find((x) => !b6.includes(x))!
  await expect.poll(active).toBe(added6)

  // 7. Shift-click (Chrome: a new window; the app has none for pages): a tab in front.
  await front()
  const b7 = await ids()
  await click(src, Y.blank!, { mods: ['shift'] })
  await expect(tabs).toHaveCount(7)
  const added7 = (await ids()).find((x) => !b7.includes(x))!
  await expect.poll(active).toBe(added7)
})
