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
  const main = (await page.locator('main.main').boundingBox())!, view = (await item.locator('webview').boundingBox())!
  expect(Math.abs(view.width - main.width)).toBeLessThan(2)
  expect(Math.abs(view.height - main.height)).toBeLessThan(2) // the toolbar overlays the page: it never takes room from it

  // The slim toolbar: back, forward, reload, the address with its lock, find and the menu; no Bot chip, no point-at, no downloads. It shows from the top edge.
  await page.mouse.move(main.x + main.width / 2, main.y + 2)
  const bar = item.getByRole('toolbar', { name: 'Browser' })
  await expect(bar).toHaveCSS('opacity', '1')
  for (const n of ['Back', 'Forward', 'Reload', 'Find in page', 'More']) await expect(bar.getByRole('button', { name: n })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Point at an element' })).toHaveCount(0)
  await expect(bar.locator('.wtb-agent')).toHaveCount(0)
  const shots = async (name: string) => {
    mkdirSync(shotPath('pinned-ws'), { recursive: true })
    const was = (await api('GET', '/api/settings')).theme
    for (const theme of ['light', 'dark']) {
      await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme })
      await page.waitForTimeout(500)
      await page.screenshot({ path: shotPath('pinned-ws', `${name}-${theme}.png`) })
    }
    await api('PUT', '/api/settings', { ...(await api('GET', '/api/settings')), theme: was })
  }
  await shots('workspace-toolbar')
  await page.mouse.move(main.x + main.width / 2, main.y + main.height / 2)
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 10_000 }) // auto-hides: the page owns the window
  await shots('workspace')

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
