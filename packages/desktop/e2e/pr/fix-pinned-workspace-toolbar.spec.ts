import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { gotoUrl, openNewTab, showChat } from '../stage'
import type { Page } from '@playwright/test'

// Pinned sites are workspaces: a tile in the rail opens the site over the whole content area (no chat, no Bot tabs), it stays alive behind a Bot,
// a link to another site opens as a tab in the Bot workspace last in front, and it loads only when first opened. 127.0.0.1 / localhost fixtures only.
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    if (p === '/favicon.ico') { res.statusCode = 404; return void res.end() }
    if (p === '/mail') return void res.end(`<title>Inbox (2)</title><body style="font:20px sans-serif;margin:0"><h1>Mail</h1><input id="note" aria-label="Note"><a id="out" href="http://localhost:${port}/other">elsewhere</a><div style="height:4000px">tall</div>`)
    if (p === '/app') return void res.end(`<title>App</title><body style="margin:0"><script>document.cookie='sess=pinned-login; path=/'; window.__msgs=[]; addEventListener('message',e=>window.__msgs.push(e.data))</script><button id="auth" onclick="window.open('/oauth','auth','width=480,height=520')" style="position:fixed;left:10px;top:10px;width:300px;height:40px">Sign in with Provider</button>`)
    if (p === '/oauth') return void res.end(`<title>Provider</title>consent<script>opener&&opener.postMessage({token:'tok-9',cookie:document.cookie,hasOpener:!!opener},'*'); setTimeout(()=>window.close(),150)</script>`)
    if (p === '/mail/next') return void res.end('<title>Mail next</title><body><h1>Next</h1>')
    res.end(`<title>Other ${p}</title><body>other`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Env = { url: string; token: string; app: import('@playwright/test').ElectronApplication }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
}
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const js = (env: Env, id: number, code: string) => env.app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i as number)!.executeJavaScript(c as string), [id, code] as const)
const sites = (page: Page) => page.locator('.rail [data-list="sites"]')

test('a pinned site is its own full-window workspace: lazy, persistent behind a Bot, links out become Bot tabs', async ({ page, env }) => {
  test.setTimeout(240_000)
  const api = mkApi(env)
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 05')!
  const botTile = page.locator(`.rail .rail-bot[data-id="${bot.id}"]`)
  await botTile.click(); await showChat(page)

  // Pin a tab: the tab leaves the Bot's strip, and the site does not load until its tile is opened.
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/mail`)
  await expect.poll(() => guestOf(env, '/mail'), { timeout: 20_000 }).not.toBeNull()
  await page.locator('.bs-tab', { hasText: /Inbox/ }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  const tile = sites(page).first()
  await expect(tile).toBeVisible()
  await expect(page.locator('.bs-tab', { hasText: /Inbox/ })).toHaveCount(0)
  await expect.poll(() => guestOf(env, '/mail')).toBeNull()
  const before = loads['/mail']!

  const rail = page.locator('.rail-scroll'), scrolled = await rail.evaluate((e) => e.scrollTop)
  // Click the tile: the rail selection moves to it, and the page fills the whole content area (no chat, no tab strip, no floating chat tab).
  await tile.click()
  await expect(tile).toHaveClass(/active/)
  await expect(botTile).not.toHaveClass(/active/)
  await expect.poll(() => guestOf(env, '/mail'), { timeout: 20_000 }).not.toBeNull()
  expect(loads['/mail']).toBe(before + 1)
  const g = (await guestOf(env, '/mail'))!
  const item = page.locator('.pws-item.on')
  await expect(item).toBeVisible()
  await expect(page.locator('.chat-stage')).toBeHidden()
  await expect(page.locator('.bs-tab')).toHaveCount(0)
  await expect(page.getByTestId('chat-edge-tab')).toHaveCount(0)
  expect(await rail.evaluate((e) => e.scrollTop)).toBe(scrolled) // opening a site never scrolls the Bots: the pinned sites are a fixed dock
  const main = (await page.locator('main.main').boundingBox())!, view = (await item.locator('webview').boundingBox())!
  expect(Math.abs(view.width - main.width)).toBeLessThan(2)
  expect(Math.abs(view.height - main.height)).toBeLessThan(2) // the toolbar overlays the page: it never takes room from it

  await expect(item.getByRole('toolbar', { name: 'Browser' })).toHaveCSS('opacity', '1') // it shows when the workspace opens, then goes
  // The slim toolbar: back, forward, reload, the address with its lock, find and the menu; no Bot chip, no point-at, no downloads. It shows from the top edge.
  await page.mouse.move(main.x + main.width / 2, main.y + 2)
  const bar = item.getByRole('toolbar', { name: 'Browser' })
  await expect(bar).toHaveCSS('opacity', '1')
  for (const n of ['Back', 'Forward', 'Reload', 'Find in page', 'More']) await expect(bar.getByRole('button', { name: n })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Point at an element' })).toHaveCount(0)
  await expect(bar.locator('.wtb-agent')).toHaveCount(0)
  const shots = async (name: string, before?: () => Promise<void>) => {
    mkdirSync(shotPath('pinned-ws'), { recursive: true })
    const was = (await api('GET', '/api/settings')).theme
    for (const theme of ['light', 'dark']) {
      await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme })
      await page.waitForTimeout(500)
      await before?.() // the bar goes when the pointer rests: move on it right before the picture
      await expect(bar).toHaveCSS('opacity', before ? '1' : '0')
      await page.screenshot({ path: shotPath('pinned-ws', `${name}-${theme}.png`) })
    }
    await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme: was })
  }
  await shots('workspace-toolbar', async () => { await page.mouse.move(main.x + 300, main.y + 30); await page.mouse.move(main.x + 320, main.y + 28) })
  await page.mouse.move(main.x + main.width / 2, main.y + main.height / 2)
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 10_000 }) // auto-hides: the page owns the window
  await expect(bar).toHaveCSS('opacity', '0')
  await shots('workspace')
  // Cmd+L reveals it and puts the cursor in the address; it stays while the field is focused.
  await page.keyboard.press('ControlOrMeta+l')
  await expect(bar).toHaveCSS('opacity', '1')
  await expect(bar.locator('input')).toBeFocused()
  await page.waitForTimeout(4000)
  await expect(bar).toHaveCSS('opacity', '1')
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 10_000 })

  // Form text and scroll survive a trip to a Bot and back, with no reload.
  await js(env, g, `document.getElementById('note').value = 'draft text'; window.scrollTo(0, 700)`)
  await botTile.click()
  await expect(page.locator('.chat-stage')).toBeVisible()
  await expect(page.locator('.pws-item')).toHaveCount(1) // parked, still mounted
  await expect(page.locator('.pws-item.on')).toHaveCount(0)
  await expect(tile).not.toHaveClass(/active/)
  await tile.click()
  await expect(page.locator('.pws-item.on')).toBeVisible()
  expect(await guestOf(env, '/mail')).toBe(g)
  expect(await js(env, g, `[document.getElementById('note').value, Math.round(window.scrollY)]`)).toEqual(['draft text', 700])
  expect(loads['/mail']).toBe(before + 1)

  // A link within the site stays in it; a link to another site opens as a normal tab in the Bot workspace last in front.
  await js(env, g, `location.href = ${JSON.stringify(`http://127.0.0.1:${port}/mail/next`)}`)
  await expect.poll(() => js(env, g, 'location.pathname')).toBe('/mail/next')
  await expect(page.locator('.pws-item.on')).toBeVisible()
  await js(env, g, `location.href = ${JSON.stringify(`http://localhost:${port}/other?x=1`)}`)
  await expect(page.locator('.pws-item.on')).toHaveCount(0)
  await expect(page.locator('.bs-tab', { hasText: 'Other' })).toHaveCount(1)
  await expect(botTile).toHaveClass(/active/)
  expect(await js(env, g, 'location.pathname')).toBe('/mail/next') // the pinned page stayed on its site

  // The menu: Ask a Bot, Send to a Bot's workspace, Close. Unpin by Close removes the tile and the page.
  await tile.click({ button: 'right' })
  for (const n of ['Open', 'Reload', 'Ask a Bot about this page', /Send to a Bot/, 'Close']) await expect(page.locator('[role^="menuitem"]', { hasText: n }).first()).toBeVisible()
  await page.locator('[role^="menuitem"]', { hasText: /^Close$/ }).click()
  await expect(sites(page)).toHaveCount(0)
  await expect.poll(() => guestOf(env, '/mail/next')).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('boathouse.pinnedSites'))).toBe('[]')
})

test('an OAuth-style window.open popup from a pinned site works (gesture gate, shared session, posts back, closes) and opens no tab', async ({ page, env }) => {
  test.setTimeout(180_000)
  const api = mkApi(env)
  const bot = ((await api('GET', '/api/agents')) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!
  await page.locator(`.rail .rail-bot[data-id="${bot.id}"]`).click(); await showChat(page)
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/app`)
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  await page.locator('.bs-tab', { hasText: /App/ }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  await sites(page).last().click()
  await expect(page.locator('.pws-item.on')).toBeVisible()
  await expect.poll(() => guestOf(env, '/app'), { timeout: 20_000 }).not.toBeNull()
  const g = (await guestOf(env, '/app'))!
  await expect.poll(() => js(env, g, 'document.cookie')).toContain('sess=pinned-login')
  const tabs = await page.locator('.bs-tab').count()
  await env.app.evaluate(({ webContents }, id) => { // a real click: the gesture gate only lets a trusted press through
    const w = webContents.fromId(id)!
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) w.sendInputEvent({ type, x: 40, y: 30, button: 'left', clickCount: 1 } as never)
  }, g)
  await expect.poll(() => js(env, g, 'window.__msgs.length'), { timeout: 15_000 }).toBeGreaterThan(0)
  expect(await js(env, g, 'window.__msgs[0]')).toEqual({ token: 'tok-9', cookie: 'sess=pinned-login', hasOpener: true })
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((x) => x.getType() !== 'webview' && !x.isDestroyed() && x.getURL().includes('/oauth')).length), { timeout: 10_000 }).toBe(0)
  await expect(page.locator('.pws-item.on')).toBeVisible() // still in the site's workspace
  expect(await page.locator('.bs-tab').count()).toBe(tabs)
})
