import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { PANEL, gotoUrl, openNewTab, openStagePanel, showChat } from '../stage'

// A normal web tab keeps its address bar and Back / Forward in view: after a navigation, a tab switch, a window resize and in macOS full screen (where it used to slide away).
// A pinned site still shows no bar (Cmd+L brings it, with Back and Forward in it); Back and Forward are also in its sidebar tile's menu and follow the menu bar's History items.
// Full screen here is the renderer's own signal (main's 'desktop:fullscreen'), not a real macOS Space. 127.0.0.1 fixtures only.
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    if (p === '/favicon.ico') { res.statusCode = 404; return void res.end() }
    res.end(`<title>Page ${p}</title><body style="font:20px sans-serif;margin:0"><h1>${p}</h1><a id="next" href="${p}/next">next</a><div style="height:2000px">tall</div>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Env = { url: string; token: string; app: import('@playwright/test').ElectronApplication }
type Page = import('@playwright/test').Page
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const js = (env: Env, id: number, code: string) => env.app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i as number)!.executeJavaScript(c as string), [id, code] as const)
const path = (env: Env, id: number) => js(env, id, 'location.pathname') as Promise<string>
/** A real click on the page's link: a scripted click has no user gesture, and Chromium then replaces the history entry, so Back would have nowhere to go. */
const clickLink = async (env: Env, id: number) => {
  const r = (await js(env, id, '(() => { const b = document.getElementById("next").getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)] })()')) as [number, number]
  await env.app.evaluate(({ webContents }, [i, x, y]) => {
    const wc = webContents.fromId(i!)!
    wc.sendInputEvent({ type: 'mouseDown', x: x!, y: y!, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x: x!, y: y!, button: 'left', clickCount: 1 })
  }, [id, r[0], r[1]] as const)
}
const settled = (env: Env, id: number) => expect.poll(() => js(env, id, 'document.readyState').catch(() => ''), { timeout: 20_000 }).toBe('complete')
/** What main sends the window on enter / leave full screen (main/window.ts), and a menu bar History or View item (main/index.ts). */
const toWindow = (env: Env, channel: string, arg: unknown) => env.app.evaluate(({ BrowserWindow }, [c, a]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.webContents.send(c as string, a) }, [channel, arg] as const)
const fullScreen = async (env: Env, page: Page, on: boolean) => { await toWindow(env, 'desktop:fullscreen', on); await expect(page.locator('html.native-fs')).toHaveCount(on ? 1 : 0) }
const resize = (env: Env, w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])
const openBot = async (env: Env, page: Page) => {
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
  const tile = page.locator(`.rail .rail-bot[data-id="${bots.find((b) => b.name === 'Bot 05')!.id}"]`)
  await tile.click(); await showChat(page)
  return tile
}

test('a normal tab keeps its address bar and Back / Forward through navigation, tab switches, resizing and full screen', async ({ page, env, size }) => {
  test.setTimeout(240_000)
  await openBot(env, page)
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/one`)
  await expect.poll(() => guestOf(env, '/one'), { timeout: 20_000 }).not.toBeNull()
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/two`)
  await expect.poll(() => guestOf(env, '/two'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/two'))!

  const tab = page.locator('.stage-item[data-kind="web"]:not(.kept)')
  const bar = tab.getByRole('toolbar', { name: 'Browser' })
  const back = bar.getByRole('button', { name: 'Back', exact: true }), fwd = bar.getByRole('button', { name: 'Forward', exact: true })
  /** The whole row is on screen, in the layout: the page starts under it. */
  const shown = async () => {
    await expect(bar).toBeVisible()
    await expect(bar).toHaveCSS('opacity', '1')
    await expect(bar).toHaveCSS('transform', 'none')
    for (const el of [back, fwd, bar.getByRole('button', { name: 'Reload' }), bar.locator('input')]) await expect(el).toBeVisible()
    await expect(async () => {
      const b = (await bar.boundingBox())!, v = (await tab.locator('webview').boundingBox())!
      expect(b.y).toBeGreaterThanOrEqual(0)
      expect(b.height).toBeGreaterThan(30)
      expect(v.y).toBeGreaterThanOrEqual(b.y + b.height - 1)
    }).toPass({ timeout: 5000 })
  }
  /** The same checks after the things that used to lose the bar, in the state the window is in now. */
  const exercise = async () => {
    await shown()
    // A navigation from the page itself (the address field is not focused, the pointer is on the page).
    await settled(env, g)
    await clickLink(env, g)
    await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/two/next')
    const box = (await tab.locator('webview').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(1200) // long enough for any auto-hide
    await shown()
    await expect(back).toBeEnabled()
    await back.click()
    await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/two')
    await shown()
    await expect(fwd).toBeEnabled()
    // A tab switch, there and back.
    await page.locator('.bs-tab', { hasText: 'Page /one' }).click()
    await expect(bar.locator('input')).toHaveValue(/\/one$/)
    await shown()
    await page.locator('.bs-tab', { hasText: 'Page /two' }).click()
    await expect(bar.locator('input')).toHaveValue(/\/two$/)
    await shown()
  }
  await exercise()

  // Resizing the window, smaller and larger.
  await resize(env, size.width - 140, size.height - 110)
  await shown()
  await resize(env, size.width + 160, size.height + 120)
  await shown()
  await resize(env, size.width, size.height)
  await shown()

  // Full screen: the row stays where it is, with no hover needed, and still after navigating and switching tabs.
  await fullScreen(env, page, true)
  await page.waitForTimeout(600)
  await exercise()
  await fullScreen(env, page, false)
  await shown()
})

test('a pinned site keeps its bar hidden (also in full screen); Cmd+L brings it with Back and Forward, and the tile menu and the menu bar step its history', async ({ page, env }) => {
  test.setTimeout(240_000)
  const botTile = await openBot(env, page)
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/app`)
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/plain`)
  await expect.poll(() => guestOf(env, '/plain'), { timeout: 20_000 }).not.toBeNull()
  const plainGuest = (await guestOf(env, '/plain'))!
  await gotoUrl(page, `http://127.0.0.1:${port}/plain/next`) // so this tab could go back too
  await expect.poll(() => path(env, plainGuest), { timeout: 20_000 }).toBe('/plain/next')
  await page.locator('.bs-tab', { hasText: 'Page /app' }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  await expect(page.locator('.bs-tab', { hasText: 'Page /app' })).toHaveCount(0)

  const tile = page.locator('.rail [data-list="sites"]').first()
  await tile.click()
  const item = page.locator('.pws-item.on')
  await expect(item).toBeVisible()
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/app'))!
  const bar = item.getByRole('toolbar', { name: 'Browser' })
  const hidden = async () => { await expect(item).not.toHaveAttribute('data-bar', { timeout: 5000 }); await expect(bar).toHaveCSS('opacity', '0') }
  const menuItem = (name: RegExp) => page.locator('[role^="menuitem"]', { hasText: name }).first()
  await hidden()
  const main = (await page.locator('main.main').boundingBox())!

  // No history yet: the tile menu offers Back and Forward, greyed out.
  await settled(env, g)
  await tile.click({ button: 'right' })
  await expect(menuItem(/^Back$/)).toBeVisible()
  await expect(menuItem(/^Back$/)).toBeDisabled()
  await expect(menuItem(/^Forward$/)).toBeDisabled()
  await page.keyboard.press('Escape')

  // Full screen changes nothing for a pinned site: no bar, and the top edge does not bring it.
  await fullScreen(env, page, true)
  await hidden()
  await page.mouse.move(main.x + main.width / 2, main.y + 2); await page.mouse.move(main.x + main.width / 2 + 30, main.y + 4)
  await page.waitForTimeout(800)
  await hidden()

  // Cmd+L brings it with the cursor in the address, and Back and Forward are in it. Going somewhere takes it away.
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar).toHaveCSS('opacity', '1')
  await expect(bar.locator('input')).toBeFocused()
  for (const n of ['Back', 'Forward']) await expect(bar.getByRole('button', { name: n, exact: true })).toBeVisible()
  await bar.locator('input').fill(`http://127.0.0.1:${port}/app/next`)
  await page.keyboard.press('Enter')
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/app/next')
  await hidden()
  await settled(env, g)

  // With the mouse and no bar: Back and Forward from the sidebar tile's menu.
  await tile.click({ button: 'right' })
  await expect(menuItem(/^Back$/)).toBeEnabled()
  await menuItem(/^Back$/).click()
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/app')
  await settled(env, g)
  await hidden()
  await tile.click({ button: 'right' })
  await expect(menuItem(/^Forward$/)).toBeEnabled()
  await menuItem(/^Forward$/).click()
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/app/next')
  await settled(env, g)

  // The menu bar's History > Back (and a swipe) reaches the pinned site, not the Bot's tab behind it; the bar in Cmd+L steps it too.
  await toWindow(env, 'web:nav', 'back')
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/app')
  expect(await path(env, plainGuest)).toBe('/plain/next')
  await settled(env, g)
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar.locator('input')).toBeFocused()
  await bar.getByRole('button', { name: 'Forward', exact: true }).click()
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/app/next')
  await hidden()

  // Back in the Bot's workspace, still in full screen: the normal tab has its whole row.
  await botTile.click()
  await expect(page.locator('.pws-item.on')).toHaveCount(0)
  const plainBar = page.locator('.stage-item[data-kind="web"]:not(.kept)').getByRole('toolbar', { name: 'Browser' })
  await expect(plainBar).toBeVisible()
  await expect(plainBar).toHaveCSS('opacity', '1')
  await expect(plainBar.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await fullScreen(env, page, false)
  await expect(plainBar).toBeVisible()
  await tile.click()
  await expect(item).toBeVisible()
  await hidden()
})

test('with a pinned site in front the menu bar drives it: Reload is on, Back and Forward only when they can run, and the Bot tabs behind it stay put', async ({ page, env }) => {
  test.setTimeout(240_000)
  const botTile = await openBot(env, page)
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/menu`)
  await expect.poll(() => guestOf(env, '/menu'), { timeout: 20_000 }).not.toBeNull()
  await page.locator('.bs-tab', { hasText: 'Page /menu' }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  await expect(page.locator('.bs-tab', { hasText: 'Page /menu' })).toHaveCount(0)

  // Behind the site: two of the Bot's own tabs, neither a page, so the app's own Back has somewhere to go.
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+Shift+i') // Details by its key: openStagePanel also clicks its folds, which the chat covers at 900px
  await page.locator(PANEL).getByRole('region', { name: 'Details', exact: true }).waitFor()
  await openStagePanel(page, 'Library')
  const front = page.locator('.chat-stage .stage-item:not(.kept)[data-tab]')
  await expect(front).toHaveCount(1)
  const behind = await front.getAttribute('data-tab')
  /** Reload, Back, Forward as the real application menu has them. */
  const menu = () => env.app.evaluate(({ Menu }) => ['view.reload', 'history.back', 'history.forward'].map((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled))
  await expect.poll(menu).toEqual([false, true, true])

  const tile = page.locator('.rail [data-list="sites"]').first()
  await tile.click()
  await expect(page.locator('.pws-item.on')).toBeVisible()
  await expect.poll(() => guestOf(env, '/menu'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/menu'))!
  await settled(env, g)
  await expect.poll(menu).toEqual([true, false, false])

  await clickLink(env, g)
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/menu/next')
  await settled(env, g)
  await expect.poll(menu).toEqual([true, true, false])

  // Reload is the one item that replays its key into the window (main/appKeys.ts replayChord).
  const before = loads['/menu/next']!, mac = await env.app.evaluate(() => process.platform === 'darwin')
  await toWindow(env, 'web:key', { key: 'r', code: 'KeyR', shift: false, meta: mac, control: !mac, alt: false })
  await expect.poll(() => loads['/menu/next'], { timeout: 20_000 }).toBeGreaterThan(before)
  await settled(env, g)

  await toWindow(env, 'web:nav', 'back')
  await expect.poll(() => path(env, g), { timeout: 20_000 }).toBe('/menu')
  await expect.poll(menu).toEqual([true, false, true])

  await botTile.click()
  await expect(page.locator('.pws-item.on')).toHaveCount(0)
  await expect(front).toHaveAttribute('data-tab', behind!)
  await expect.poll(menu).toEqual([false, true, true])
})
