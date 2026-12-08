import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, showChat } from '../stage'

// The web tab's address field is Chrome's omnibox: clicking it selects the address and lists open tabs, pinned sites and most-visited pages over the page's webview;
// typing completes the top match inline; Enter goes, Esc steps back; the pinned workspace's slim toolbar does the same; a Bot's tab never lists the owner's history.
// Local fixture pages and fixture history only (never the internet, never the owner's Chrome).
const SHOTS = '/tmp/claude-1001/omnibox'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/favicon.ico') { res.statusCode = 404; return void res.end() }
    const name = p === '/' ? 'Home Fixture' : p === '/bot' ? 'Bot Fixture' : `Page ${p}`
    res.end(`<title>${name}</title><body style="font:20px sans-serif;margin:0;padding:24px;background:#fff;color:#111"><h1>${name}</h1><p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. The page under the address drop-down.</p><div style="height:900px;background:linear-gradient(#e8f0ff,#fff)">filler</div>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const NOW = Date.now()
const hist = (url: string, title: string, visits: number, ago = 3_600_000) => ({ kind: 'visited' as const, title, url, at: NOW - ago, visits })
const guestUrls = (app: import('@playwright/test').ElectronApplication) => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.getURL()))
const seed = (page: Page, localHome: boolean) => page.evaluate(([p, local]) => window.desktop.chromeOwner.e2eHistory!({
  history: [
    { kind: 'visited', title: 'GitHub', url: 'https://github.test/', at: Date.now() - 3_600_000, visits: 40 },
    { kind: 'visited', title: 'natejly/tabs', url: 'https://github.test/natejly/tabs', at: Date.now() - 7_200_000, visits: 12 },
    { kind: 'visited', title: 'Hacker News', url: 'https://news.test/', at: Date.now() - 86_400_000, visits: 25 },
    { kind: 'visited', title: 'Weather today', url: 'https://weather.test/today', at: Date.now() - 600_000, visits: 3 },
    ...(local ? [{ kind: 'visited' as const, title: 'Home Fixture', url: `http://localhost:${p}/`, at: Date.now() - 1000, visits: 2 }] : []),
  ],
  bookmarks: [{ kind: 'bookmark', title: 'Bookmarked docs', url: 'https://docs.test/', at: Date.now() - 9 * 86_400_000 }],
}), [port, localHome] as const)
void hist

const webItem = (page: Page) => page.locator('.stage-item[data-kind="web"]:not(.kept)')
const field = (scope: Locator) => scope.getByTestId('omnibox').getByRole('textbox')
const drop = (scope: Locator) => scope.getByTestId('addr-suggest')
const selected = (f: Locator) => f.evaluate((el: HTMLInputElement) => ({ v: el.value, s: el.selectionStart, e: el.selectionEnd }))
/** The row at the dropdown's middle is a row of the list: nothing (the webview) is drawn over it. */
const onTop = (page: Page, d: Locator) => d.evaluate((el) => {
  const b = el.getBoundingClientRect()
  return [0.25, 0.5, 0.75].every((f) => { const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height * f); return !!hit && el.contains(hit) })
})
const shots = async (page: Page, name: string, env: { url: string; token: string }, before: () => Promise<void>) => {
  mkdirSync(SHOTS, { recursive: true })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const get = async () => (await (await fetch(`${env.url}/api/settings`, { headers: auth })).json()) as Record<string, unknown>
  const was = (await get()).theme
  for (const theme of ['light', 'dark']) {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...(await get()), theme }) })
    await page.waitForTimeout(600)
    await before()
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...(await get()), theme: was }) })
}

test('a click lists tabs, pinned sites and top sites above the page; typing completes inline; Enter goes; Esc steps back', async ({ page, env }) => {
  test.setTimeout(240_000)
  await seed(page, true)
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
  await page.locator(`.rail .rail-bot[data-id="${bots.find((b) => b.name === 'Bot 05')!.id}"]`).click(); await showChat(page)

  // Two pages: one will be the "other tab" to switch to, the second is where the address is used.
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/other`)
  await expect.poll(async () => (await guestUrls(env.app)).some((u) => u.endsWith('/other')), { timeout: 20_000 }).toBe(true)
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/mine`)
  await expect.poll(async () => (await guestUrls(env.app)).some((u) => u.endsWith('/mine')), { timeout: 20_000 }).toBe(true)
  const item = webItem(page), f = field(item), list = drop(item)
  await expect(f).toHaveValue(`http://127.0.0.1:${port}/mine`)
  await expect(list).toHaveCount(0)

  // Click: the whole address is selected and the list is up at once, over the page, with no typing.
  await f.click()
  await expect(list).toBeVisible()
  await expect.poll(async () => { const s = await selected(f); return s.s === 0 && s.e === s.v.length }).toBe(true)
  await expect(list.locator('[data-kind="tab"]')).toHaveCount(1)
  await expect(list.locator('[data-kind="tab"]')).toContainText('Switch to tab')
  await expect(list.locator('[data-kind="tab"]')).toContainText('Page /other')
  await expect(list.getByRole('option', { name: /GitHub/ })).toBeVisible() // most visited
  await expect(list.getByRole('option', { name: /Hacker News/ })).toBeVisible()
  expect(await onTop(page, list), 'the drop-down is drawn over the webview').toBe(true)
  const box = (await list.boundingBox())!, view = (await item.locator('webview').boundingBox())!
  expect(box.y).toBeGreaterThan(view.y - 60); expect(box.y + box.height).toBeGreaterThan(view.y + 20) // it hangs over the page
  await shots(page, 'click-empty', env, async () => { await f.click(); await expect(list).toBeVisible() })

  // Esc: the list goes and the field is the page's own address again.
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(f).toHaveValue(`http://127.0.0.1:${port}/mine`)
  await expect(f).not.toBeFocused()

  // Typing a prefix completes the top match inline, the completed part selected; Backspace drops it, Tab keeps it.
  await f.click()
  await page.keyboard.type('gith')
  await expect(f).toHaveValue('github.test')
  expect(await selected(f)).toEqual({ v: 'github.test', s: 4, e: 11 })
  await expect(list.getByRole('option').first()).toContainText('github.test')
  await expect(list.locator('[data-kind="search"]')).toContainText('Google Search')
  await expect(list.getByRole('option', { name: /natejly\/tabs/ })).toBeVisible()
  expect(await onTop(page, list)).toBe(true)
  await shots(page, 'typing-inline', env, async () => { await f.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('gith'); await expect(f).toHaveValue('github.test') })
  await page.keyboard.press('Backspace')
  await expect(f).toHaveValue('gith')
  expect(await selected(f)).toEqual({ v: 'gith', s: 4, e: 4 })
  await page.keyboard.press('Backspace'); await page.keyboard.type('h') // typed again: the completion comes back
  await expect(f).toHaveValue('github.test')
  await page.keyboard.press('Tab')
  expect(await selected(f)).toMatchObject({ v: 'github.test', s: 11, e: 11 })
  await expect(f).toBeFocused() // Tab accepts, it does not leave the field

  // Down shows a row's address in the field, Esc puts the typed text back; Shift+Delete forgets a history row.
  await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('wea')
  await expect(f).toHaveValue('weather.test')
  await page.keyboard.press('ArrowDown')
  await expect(f).toHaveValue('https://weather.test/today')
  await page.keyboard.press('ArrowUp') // back to the top row: the typed text and its completion
  await expect(f).toHaveValue('weather.test')
  await page.keyboard.press('ArrowDown')
  await expect(list.locator('.ab-row.sel')).toContainText('Weather today')
  await page.keyboard.press('Shift+Delete')
  await expect(list.getByRole('option', { name: /Weather today/ })).toHaveCount(0)
  await expect.poll(() => page.evaluate(async () => (await window.desktop.chromeOwner.suggest('wea')).rows.length)).toBe(0) // gone from history itself

  // Esc with text typed: the page's own address comes back and the list goes.
  await page.keyboard.press('Escape')
  await expect(f).toHaveValue(`http://127.0.0.1:${port}/mine`)
  await expect(list).toHaveCount(0)

  // Enter goes to the completed address (a local page, so it loads).
  await f.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(`localhost:${String(port).slice(0, 4)}`)
  await expect(f).toHaveValue(`localhost:${port}`)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await guestUrls(env.app)).includes(`http://localhost:${port}/`), { timeout: 20_000 }).toBe(true)
  await expect(f).not.toBeFocused()

  // Switch to tab: a click on the row shows that tab, no new page.
  const before = (await guestUrls(env.app)).length
  await f.click()
  await list.locator('[data-kind="tab"]').click()
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox')).toContainText('127.0.0.1')
  expect((await guestUrls(env.app)).length).toBe(before)

  // Search: text that is not an address goes to the engine.
  await f.click(); await page.keyboard.type('how tall is everest')
  await expect(list.getByRole('option').first()).toContainText('how tall is everest')
  await expect(list.locator('[data-kind="search"]')).toHaveCount(1)
})

test('a pinned site workspace has the same address drop-down, over its page', async ({ page, env }) => {
  test.setTimeout(240_000)
  await seed(page, true)
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[]
  await page.locator(`.rail .rail-bot[data-id="${bots.find((b) => b.name === 'Bot 05')!.id}"]`).click(); await showChat(page)
  await openNewTab(page); await gotoUrl(page, `http://127.0.0.1:${port}/pinned`)
  await expect.poll(async () => (await guestUrls(env.app)).some((u) => u.endsWith('/pinned')), { timeout: 20_000 }).toBe(true)
  await page.locator('.bs-tab', { hasText: /Page \/pinned/ }).click({ button: 'right' })
  await page.locator('.bs-menu-item', { hasText: 'Pin to sidebar' }).click()
  const tile = page.locator('.rail [data-list="sites"]').first()
  await tile.click()
  const ws = page.locator('.pws-item.on')
  await expect(ws).toBeVisible()
  await expect.poll(async () => (await guestUrls(env.app)).some((u) => u.endsWith('/pinned'))).toBe(true)

  await page.keyboard.press('ControlOrMeta+l')
  const f = field(ws), list = drop(ws)
  await expect(f).toBeFocused()
  await expect(list).toBeVisible()
  await expect(list.getByRole('option', { name: /GitHub/ })).toBeVisible()
  expect(await onTop(page, list)).toBe(true)
  await shots(page, 'pinned-workspace', env, async () => { await page.keyboard.press('Escape'); await page.keyboard.press('ControlOrMeta+l'); await expect(list).toBeVisible() })
  await page.keyboard.type('gith')
  await expect(f).toHaveValue('github.test')
  await page.keyboard.press('Backspace')
  await expect(f).toHaveValue('gith')
  await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(`localhost:${String(port).slice(0, 4)}`)
  await expect(f).toHaveValue(`localhost:${port}`)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await guestUrls(env.app)).some((u) => u.startsWith(`http://localhost:${port}`)), { timeout: 20_000 }).toBe(true)
})

test('a Bot page never lists the owner history', async ({ page, env }) => {
  test.setTimeout(240_000)
  await seed(page, false)
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(env.url + p, { method: m, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json() as Promise<any> }
  const id = (await call('GET', '/api/agents')).find((b: { name: string }) => b.name === 'Bot 05').id
  await call('PUT', '/api/plugins/boathouse-browser/enabled', { enabled: true })
  const a = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id)
  await call('PATCH', `/api/agents/${id}`, { plugins: [...new Set([...(a.plugins ?? []), 'boathouse-browser'])] })
  const before = readFileSync(env.fakeScript, 'utf8')
  try {
    const script = JSON.parse(before)
    writeFileSync(env.fakeScript, JSON.stringify({ ...script, 'ac-open': { match: 'ac open the page', steps: [{ tool: 'tool_search', input: { query: 'select:boathouse_browser' } }, { tool: 'boathouse_browser', input: { action: 'tab_new', url: `http://127.0.0.1:${port}/bot` } }] } }))
    await page.reload(); await page.locator('.rail').waitFor()
    await seed(page, false)
    await page.locator(`.rail .rail-bot[data-id="${id}"]`).click(); await page.locator('.cs-chat').waitFor()
    await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: 'ac open the page' })
    for (const t0 = Date.now(); ;) {
      for (const ap of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${ap.approvalId}/resolve`, { resolution: 'allow-once', actionHash: ap.actionHash }).catch(() => {})
      const st = (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === id).status
      if (st === 'idle' && Date.now() - t0 > 1500) break // a Bot page opens in the background: it is not mounted (no guest) until shown
      if (Date.now() - t0 > 60_000) throw new Error('the run did not finish')
      await new Promise((r) => setTimeout(r, 500))
    }
    if (await page.locator('.chat-stage').getAttribute('data-stage') !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await page.locator('.top-rail .bs-tab', { hasText: 'Bot Fixture' }).locator('[role="tab"]').first().click()
    const bar = page.locator('.stage-item[data-kind="botweb"]:not(.kept)').getByTestId('omnibox')
    await expect(bar).toBeVisible()
    const f = bar.getByRole('textbox')
    await f.click()
    await page.keyboard.type('gith')
    await page.waitForTimeout(600)
    await expect(page.getByTestId('addr-suggest')).toHaveCount(0)
    await expect(page.locator('.ab-drop')).toHaveCount(0)
    // and the owner's history is not reachable from the page the Bot drives either: no inline completion
    expect(await f.inputValue()).not.toContain('github.test')
  } finally { writeFileSync(env.fakeScript, before) }
})
