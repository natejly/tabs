import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { _electron as electron, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { gotoUrl, openNewTab, showChat } from '../stage'

// Pinned sites: right-click a tab > Pin to sidebar moves the very same page (same webContents, no reload) under the Bots, with its best icon in a Bot-sized tile.
// It survives a restart, opens in the main area, can be handed to a Bot (same webContents) and taken back, reordered, unpinned or closed. 127.0.0.1 fixtures only.
const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([n, td, c]) }
/** A solid-colour square PNG of `px` pixels. */
const png = (px: number, [r, g, b]: number[]) => {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: px }, () => [r, g, b]).flat())])
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: px }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
let srv: Server, port = 0
const loads: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/fav16.png') { res.setHeader('content-type', 'image/png'); return void res.end(png(16, [200, 30, 30])) }
    if (p === '/apple.png') { res.setHeader('content-type', 'image/png'); return void res.end(png(180, [20, 90, 200])) }
    if (p === '/mail' || p === '/cal' || p === '/plain' || p === '/other') loads[p] = (loads[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    const icons = '<link rel="icon" sizes="16x16" href="/fav16.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple.png">'
    if (p === '/mail') return void res.end(`<title>Inbox (3) - me@example.com</title>${icons}<body style="font:20px sans-serif"><h1>Mail</h1><input id="note" aria-label="Note"><a id="out" href="http://localhost:${port}/other">elsewhere</a><div style="height:4000px">tall</div>`)
    if (p === '/cal') return void res.end(`<title>Calendar</title>${icons}<body><h1>Calendar</h1>`)
    if (p === '/plain') return void res.end('<title>Plain Notes</title><body><h1>No icons here</h1>')
    if (p === '/favicon.ico') { res.statusCode = 404; return void res.end() }
    res.end(`<title>Other ${p}</title><body>other`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Env = { url: string; token: string; root: string; app: import('@playwright/test').ElectronApplication }
const mkApi = (env: Env) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  return async (m: string, p: string, body?: unknown): Promise<any> => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() }
}
const base = () => `http://127.0.0.1:${port}`
const guestOf = (env: Env, part: string) => env.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes(p))?.id ?? null, part)
const webviews = (env: Env) => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.id).sort())
const sites = (page: Page) => page.locator('.rail [data-list="sites"]')
const menuItem = (page: Page, name: RegExp | string) => page.locator('[role^="menuitem"]', { hasText: name }).first()

async function openTab(page: Page, env: Env, path: string, host = '127.0.0.1') {
  await openNewTab(page)
  await gotoUrl(page, `http://${host}:${port}${path}`)
  await expect.poll(() => guestOf(env, path), { timeout: 20_000 }).not.toBeNull()
  return (await guestOf(env, path))!
}
async function pinFromStrip(page: Page, title: RegExp) {
  await page.locator('.bs-tab', { hasText: title }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
}
const shots = async (page: Page, env: Env, api: ReturnType<typeof mkApi>, name: string, target: Locator) => {
  mkdirSync(shotPath('pinned-sites'), { recursive: true })
  const was = (await api('GET', '/api/settings')).theme
  for (const theme of ['light', 'dark']) {
    await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme })
    await page.waitForTimeout(500)
    await target.screenshot({ path: shotPath('pinned-sites', `${name}-${theme}.png`) })
  }
  await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme: was })
  void env
}

test('pin from a tab keeps the same page, shows the best icon in a Bot-sized tile, and persists', async ({ page, env }) => {
  test.setTimeout(240_000)
  const api = mkApi(env)
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 05')!
  await page.locator(`.rail .rail-bot[data-id="${bot.id}"]`).click(); await showChat(page)

  await openTab(page, env, '/other')
  const g = await openTab(page, env, '/mail')
  expect(loads['/mail']).toBe(1)
  await page.evaluate(() => undefined)
  const ids0 = await webviews(env)
  await expect(page.locator('.bs-tab', { hasText: 'Inbox (3)' })).toHaveCount(1)

  await pinFromStrip(page, /Inbox/)
  const t = sites(page).first()
  await expect(sites(page)).toHaveCount(1)
  await expect(page.locator('.bs-tab', { hasText: 'Inbox (3)' })).toHaveCount(0) // out of the strip
  await expect(page.locator('.bs-tab', { hasText: 'Other' })).toHaveCount(1)
  expect(await guestOf(env, '/mail')).toBe(g) // the same webContents
  expect(await webviews(env)).toEqual(ids0)
  expect(loads['/mail']).toBe(1) // no reload
  // The icon is the apple-touch-icon (180px, blue), not the 16px favicon (red); the unread count shows as a badge; the label is the page title.
  await expect(t).toHaveAttribute('aria-label', /Inbox \(3\)/)
  await expect(t.locator('.rail-site-ico img')).toBeVisible({ timeout: 15_000 })
  const px = await t.locator('.rail-site-ico img').evaluate(async (img: HTMLImageElement) => { await img.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d')!; x.drawImage(img, 0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data] })
  expect(px[2]!).toBeGreaterThan(px[0]! + 100) // blue, from apple-touch-icon
  await expect(t.locator('.rail-count')).toHaveText('3')
  // Same size, radius and place as a Bot tile; directly under the Bots.
  const a = (await t.boundingBox())!, b = (await page.locator('.rail .rail-bot').first().boundingBox())!
  expect(Math.round(a.width)).toBe(Math.round(b.width)); expect(Math.round(a.height)).toBe(Math.round(b.height))
  expect(await t.evaluate((el) => getComputedStyle(el).borderRadius)).toBe(await page.locator('.rail .rail-bot').first().evaluate((el) => getComputedStyle(el).borderRadius))
  const lastBot = (await page.locator('.rail .rail-bot').last().boundingBox())!
  expect(a.y).toBeGreaterThan(lastBot.y)
  expect(await t.getAttribute('tabindex')).not.toBe('-1')

  // A second pin with no icon at all: the site's letter on a colour from its domain.
  await openTab(page, env, '/plain', 'localhost')
  await pinFromStrip(page, /Plain Notes/)
  await expect(sites(page)).toHaveCount(2)
  await expect(sites(page).nth(1).locator('.rail-site-ico.letter')).toHaveText('L')
  await expect(sites(page).nth(1).locator('.rail-site-ico.letter')).toBeVisible()

  // Click: the page shows in the main area, full size; the tile is active; navigating inside it stays in it; a link to another site is a new tab.
  await t.click()
  await expect(t).toHaveClass(/active/)
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toHaveCount(1)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  expect(loads['/mail']).toBe(1)
  await expect(page.locator('.bs-tab', { hasText: 'Other' })).toHaveCount(1)
  const tabsBefore = await page.locator('.bs-tab').count()
  await env.app.evaluate(({ webContents }, [id, url]) => { void webContents.fromId(id as number)!.executeJavaScript(`location.href=${JSON.stringify(url)}`) }, [g, `http://localhost:${port}/other?x=1`] as const)
  await expect.poll(() => page.locator('.bs-tab').count()).toBe(tabsBefore + 1) // opened as a tab
  expect(await guestOf(env, '/mail')).toBe(g) // and the pinned page stayed where it was
  await shots(page, env, api, 'sidebar', page.locator('.rail'))

  // Reorder by keyboard (Alt+Down), persisted.
  await sites(page).first().focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(sites(page).first()).toHaveAttribute('aria-label', /Plain Notes/)
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('boathouse.pinnedSites') ?? '[]').map((p: { title: string }) => p.title))
  expect((await saved())[0]).toBe('Plain Notes')

  // Restart (the window reloads: new webviews, same pins), still pinned and in order, and the page is kept running in the background.
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(sites(page)).toHaveCount(2)
  await expect(sites(page).first()).toHaveAttribute('aria-label', /Plain Notes/)
  await expect(page.locator('.bs-tab', { hasText: /Inbox/ })).toHaveCount(0)
  await expect.poll(() => guestOf(env, '/mail'), { timeout: 20_000 }).not.toBeNull() // kept alive: loaded without being opened
  await expect(sites(page).filter({ hasText: '' }).nth(1).locator('.rail-count')).toHaveText('3', { timeout: 20_000 })
})

test('send to a Bot hands the live page with an indicator; take back returns it; unpin and close persist', async ({ page, env }) => {
  test.setTimeout(240_000)
  const api = mkApi(env)
  const bots = (await api('GET', '/api/agents')) as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 05')!, other = bots.find((b) => b.name === 'Bot 06')!
  await page.locator(`.rail .rail-bot[data-id="${bot.id}"]`).click(); await showChat(page)
  await page.evaluate(() => localStorage.removeItem('boathouse.pinnedSites'))
  await page.reload(); await page.locator('.rail').waitFor()
  const g = await openTab(page, env, '/cal')
  await pinFromStrip(page, /Calendar/)
  const t = sites(page).first()
  await expect(t).toBeVisible()
  const ids0 = await webviews(env)

  // Keyboard: Shift+F10 opens the tile's menu.
  await t.focus(); await page.keyboard.press('Shift+F10')
  await expect(menuItem(page, 'Reload')).toBeVisible()
  await page.keyboard.press('Escape')
  await t.click({ button: 'right' })
  for (const n of ['Open', 'Reload', 'Copy link', 'Rename', 'Send to workspace', 'Unpin (move back to tabs)', 'Close']) await expect(menuItem(page, n)).toBeVisible()
  await menuItem(page, 'Send to workspace').click()
  await menuItem(page, other.name).click()
  const sheet = page.getByRole('dialog', { name: /^Hand this page to .*\?$/ })
  await sheet.getByRole('checkbox', { name: /^Share my login for / }).uncheck()
  await sheet.getByRole('button', { name: 'Hand off' }).click()
  await expect(page.locator('.wtb-drive')).toContainText(`${other.name} is driving`)
  expect(await guestOf(env, '/cal')).toBe(g) // same webContents
  expect(await webviews(env)).toEqual(ids0)
  expect(loads['/cal']).toBe(1)
  await expect(sites(page)).toHaveCount(1) // still pinned
  await expect(t.locator('.rail-site-drv')).toHaveAttribute('aria-label', `${other.name} is driving`)
  await shots(page, env, api, 'driving', page.locator('.rail'))
  await page.locator('.wtb-drive').getByRole('button', { name: 'Take back' }).click()
  await expect(page.locator('.wtb-drive')).toHaveCount(0)
  await expect(t.locator('.rail-site-drv')).toHaveCount(0)
  await expect(sites(page)).toHaveCount(1)
  expect(await guestOf(env, '/cal')).toBe(g)
  expect(loads['/cal']).toBe(1)
  await expect(page.locator('.bs-tab', { hasText: 'Calendar' })).toHaveCount(0) // back in the sidebar, not the strip

  // Rename, then Unpin moves it back to the tab strip (same page).
  await t.click({ button: 'right' }); await menuItem(page, 'Rename').click()
  await page.getByRole('textbox', { name: 'Site name' }).fill('Work calendar'); await page.keyboard.press('Enter')
  await expect(t).toHaveAttribute('aria-label', 'Work calendar')
  await t.click({ button: 'right' }); await menuItem(page, 'Unpin (move back to tabs)').click()
  await expect(sites(page)).toHaveCount(0)
  await expect(page.locator('.bs-tab', { hasText: 'Calendar' })).toHaveCount(1)
  expect(await guestOf(env, '/cal')).toBe(g)

  // Pin again, then Close: gone from the sidebar and the page is closed; it stays gone after a restart.
  await pinFromStrip(page, /Calendar/)
  await sites(page).first().click({ button: 'right' }); await menuItem(page, /^Close$/).click()
  await expect(sites(page)).toHaveCount(0)
  await expect.poll(() => guestOf(env, '/cal')).toBeNull()
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(sites(page)).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('boathouse.pinnedSites'))).toBe('[]')
})

test('a real app restart keeps the pin and brings the page back', async ({ env }) => {
  test.setTimeout(240_000)
  const user = join(env.root, 'user-restart')
  const launch = async () => {
    const app = await electron.launch({
      args: [join(import.meta.dirname, '../..'), `--user-data-dir=${user}`],
      env: { ...process.env, PORT: new URL(env.url).port, BOATHOUSE_DATA_ROOT: join(env.root, 'data'), BOATHOUSE_NO_DAEMON: '1', BOATHOUSE_E2E: '1', BOATHOUSE_FAKE_PROVIDER: '1', BOATHOUSE_BROWSER_TEST_LOOPBACK: '1' },
    })
    let w: Page | undefined
    for (let i = 0; i < 120 && !w; i++) { w = app.windows().find((p) => p.url() && p.url() !== 'about:blank' && !p.url().includes('#/quick')); if (!w) await new Promise((r) => setTimeout(r, 250)) }
    await w!.locator('.rail').waitFor({ timeout: 30_000 })
    return { app, w: w! }
  }
  let { app, w } = await launch()
  await w.evaluate(([u]) => {
    localStorage.setItem('boathouse.pinnedSites', JSON.stringify([{ id: 'rs1', url: u, home: u, title: 'Calendar' }]))
  }, [`${base()}/cal`])
  await app.close()
  ;({ app, w } = await launch())
  try {
    await expect(w.locator('.rail [data-list="sites"]')).toHaveCount(1, { timeout: 20_000 })
    await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().some((x) => x.getType() === 'webview' && x.getURL().includes('/cal')), null), { timeout: 30_000 }).toBe(true)
  } finally { await app.close() }
})
