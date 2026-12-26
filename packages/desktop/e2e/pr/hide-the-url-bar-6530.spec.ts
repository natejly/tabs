import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, showChat } from '../stage'

// A pinned site shows no address bar: not when it opens, not from the top edge. Cmd+L brings it for editing; Escape, leaving it or a navigation takes it away.
// A normal tab keeps its toolbar row, and Back / Reload still work on a pinned site from the keyboard. 127.0.0.1 fixtures only.
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    if (p === '/favicon.ico') { res.statusCode = 404; return void res.end() }
    res.end(`<title>${p === '/plain' ? 'Plain page' : `App ${p}`}</title><body style="font:20px sans-serif;margin:0"><h1>${p}</h1><div style="height:2000px">tall</div>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Env = { url: string; token: string; app: import('@playwright/test').ElectronApplication }
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
/** A key with Cmd (Ctrl off the Mac) pressed in the page itself: the before-input-event path a real keystroke takes when the page holds the keyboard. */
const pageKey = (env: Env, id: number, keyCode: string) => env.app.evaluate(({ webContents }, [i, k]) => {
  const wc = webContents.fromId(i as number)!, modifiers = [process.platform === 'darwin' ? 'meta' : 'control']
  wc.focus()
  wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers } as never); wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers } as never)
}, [id, keyCode] as const)
const js = (env: Env, id: number, code: string) => env.app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i as number)!.executeJavaScript(c as string), [id, code] as const)

test('a pinned site has no address bar; a normal tab keeps it; Cmd+L brings it until Escape, blur or a navigation', async ({ page, env }) => {
  test.setTimeout(240_000)
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
  const botTile = page.locator(`.rail .rail-bot[data-id="${bots.find((b) => b.name === 'Bot 05')!.id}"]`)
  await botTile.click(); await showChat(page)

  // Two tabs: one gets pinned to the sidebar, the other stays a normal tab.
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/app`)
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/plain`)
  await expect.poll(() => guestOf(env, '/plain'), { timeout: 20_000 }).not.toBeNull()
  await page.locator('.bs-tab', { hasText: 'App /app' }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  await expect(page.locator('.bs-tab', { hasText: 'App /app' })).toHaveCount(0)

  // The normal tab: its toolbar row is there, and the page starts under it.
  const plain = page.locator('.stage-item[data-kind="web"]:not(.kept)')
  const plainBar = plain.getByRole('toolbar', { name: 'Browser' })
  const plainShown = async () => {
    await expect(plainBar).toBeVisible()
    await expect(plainBar).toHaveCSS('opacity', '1')
    const b = (await plainBar.boundingBox())!, v = (await plain.locator('webview').boundingBox())!
    expect(b.height).toBeGreaterThan(30)
    expect(v.y).toBeGreaterThanOrEqual(b.y + b.height - 1)
  }
  await page.locator('.bs-tab', { hasText: 'Plain page' }).click()
  await plainShown()

  // The pinned site: no bar when it opens (no peek), and the page has the whole content area.
  const tile = page.locator('.rail [data-list="sites"]').first()
  await tile.click()
  const item = page.locator('.pws-item.on')
  await expect(item).toBeVisible()
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/app'))!
  const bar = item.getByRole('toolbar', { name: 'Browser' })
  await expect(bar).toHaveCSS('opacity', '0')
  await expect(item).not.toHaveAttribute('data-bar')
  const main = (await page.locator('main.main').boundingBox())!, view = (await item.locator('webview').boundingBox())!
  expect(Math.abs(view.y - main.y)).toBeLessThan(2)
  expect(Math.abs(view.height - main.height)).toBeLessThan(2)
  expect(Math.abs(view.width - main.width)).toBeLessThan(2)
  // The top edge does not bring it either.
  await page.mouse.move(main.x + main.width / 2, main.y + 2); await page.mouse.move(main.x + main.width / 2 + 30, main.y + 4)
  await page.waitForTimeout(800)
  await expect(bar).toHaveCSS('opacity', '0')
  const settled = () => expect.poll(() => js(env, g, 'document.readyState').catch(() => ''), { timeout: 20_000 }).toBe('complete') // a page between two documents drops a key press
  const hidden = async () => { await expect(item).not.toHaveAttribute('data-bar', { timeout: 5000 }); await expect(bar).toHaveCSS('opacity', '0') }

  // Cmd+L: the bar comes with the cursor in the address, and stays while it is there. Escape takes it away.
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar).toHaveCSS('opacity', '1')
  await expect(bar.locator('input')).toBeFocused()
  await page.waitForTimeout(1500)
  await expect(bar).toHaveCSS('opacity', '1')
  await page.keyboard.press('Escape')
  await hidden()

  // Leaving the field for the page takes it away.
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar.locator('input')).toBeFocused()
  await page.mouse.click(main.x + main.width / 2, main.y + main.height / 2)
  await hidden()

  // Going somewhere from it takes it away.
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar.locator('input')).toBeFocused()
  await bar.locator('input').fill(`http://127.0.0.1:${port}/app/next`)
  await page.keyboard.press('Enter')
  await expect.poll(() => js(env, g, 'location.pathname'), { timeout: 20_000 }).toBe('/app/next')
  await hidden()
  await settled()

  // The page holds the keyboard now: Cmd+L pressed in it brings the bar too. A bar button that was used does not keep it up: the page went somewhere, so it goes.
  await pageKey(env, g, 'l')
  await expect(bar).toHaveCSS('opacity', '1')
  await expect(bar.locator('input')).toBeFocused()
  await bar.getByRole('button', { name: 'Back', exact: true }).click()
  await expect.poll(() => js(env, g, 'location.pathname'), { timeout: 20_000 }).toBe('/app')
  await hidden()
  await settled()

  // With no bar, the keyboard still drives the page: Forward, Back, Reload.
  await pageKey(env, g, ']')
  await expect.poll(() => js(env, g, 'location.pathname'), { timeout: 20_000 }).toBe('/app/next')
  await settled()
  await pageKey(env, g, '[')
  await expect.poll(() => js(env, g, 'location.pathname'), { timeout: 20_000 }).toBe('/app')
  await settled()
  const before = loads['/app']!, plainLoads = loads['/plain']!
  await pageKey(env, g, 'r')
  await expect.poll(() => loads['/app'], { timeout: 20_000 }).toBeGreaterThan(before)
  expect(loads['/plain']).toBe(plainLoads) // the Bot's tab behind the site is not the one that reloads
  await hidden()

  // Switching follows at once: the Bot's normal tab has its bar, and the site has none when it comes back.
  await botTile.click()
  await expect(page.locator('.pws-item.on')).toHaveCount(0)
  await plainShown()
  await tile.click()
  await expect(item).toBeVisible()
  await expect(bar).toHaveCSS('opacity', '0')
  await page.waitForTimeout(800)
  await expect(bar).toHaveCSS('opacity', '0')
})
