import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { boxOf, expect, stubApi, test, type Box } from '../fixtures'
import { devOn } from '../devMode'
import { openFolds, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { dismissAddress, gotoUrl, openNewTab, openSessions, openStagePanel, setLayout } from '../stage'

// The shared parts every page is built from (buttons, fields, menus, dialogs, the way back to the chat), measured: nothing covers a control, text on a button reads, a focused field shows it, rows and cards keep their shape.
const SHOTS = shotPath('design-shared')
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))
const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png` })
type Env = { url: string; token: string; throwaway: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
  return r.json()
}
const openBot = async (page: Page, env: Env) => { await page.reload(); await page.locator('.rail').waitFor(); await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click() }
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
/** WCAG contrast of two CSS colours; a see-through one is laid over `under` first. */
const contrast = (page: Page, a: string, b: string, under = b) => page.evaluate(([a, b, under]) => {
  const x = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  const lum = (...layers: string[]) => {
    x.clearRect(0, 0, 1, 1)
    for (const c of layers) { x.fillStyle = c; x.fillRect(0, 0, 1, 1) }
    const f = (v: number) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, d = x.getImageData(0, 0, 1, 1).data
    return 0.2126 * f(d[0]!) + 0.7152 * f(d[1]!) + 0.0722 * f(d[2]!)
  }
  const [p, q] = [lum(under!, a!), lum(under!, b!)].sort((m, n) => n - m) as [number, number]
  return (p + 0.05) / (q + 0.05)
}, [a, b, under])

test('main buttons: one readable blue, a switched-off one looks off, a busy one hides its words', async ({ page }) => {
  const r = await page.evaluate(() => {
    const host = document.createElement('div')
    host.innerHTML = '<button class="btn primary">Go</button><button class="ui-btn primary">Go</button><button class="btn primary" disabled>Go</button><button class="btn primary" aria-busy="true">Go</button>'
    host.style.cssText = 'position:fixed;top:60px;left:120px;z-index:99;display:flex;gap:8px'
    document.querySelector('.app')!.append(host)
    const out = [...host.children].map((b) => { const c = getComputedStyle(b); return { bg: c.backgroundColor, fg: c.color } })
    host.remove()
    return out
  })
  expect(await contrast(page, r[0]!.fg, r[0]!.bg)).toBeGreaterThanOrEqual(4.5)
  expect(r[1]!.bg, 'both kinds of button have the same blue').toBe(r[0]!.bg)
  expect(await contrast(page, r[1]!.fg, r[1]!.bg)).toBeGreaterThanOrEqual(4.5)
  expect(r[2]!.bg, 'off is not the live blue').not.toBe(r[0]!.bg)
  expect(r[3]!.fg, 'the spinner is alone on a busy button').toBe('rgba(0, 0, 0, 0)')
})

test('the way back to the chat sits beside the page, never on it, and comes out under the pointer and the keyboard', async ({ page, env }) => {
  const e = env as unknown as Env, before = await call(e, 'GET', '/api/settings')
  const tab = page.getByTestId('chat-edge-tab'), main = page.locator('main.main')
  try {
    for (const side of ['right', 'left'] as const) {
      await call(e, 'PUT', '/api/settings', { ...before, stageSide: side })
      await openBot(page, e)
      await setLayout(page, 'full')
      await expect(page.locator('.chat-stage')).toHaveAttribute('data-side', side)
      await expect(tab).toBeVisible()
      await page.mouse.move(500, 300)
      await expect.poll(async () => (await boxOf(tab)).width).toBeLessThan(20)
      expect(overlap(await boxOf(tab), await boxOf(main)), `${side}: at rest it covers nothing of the page`).toBe(0)
      expect(await contrast(page, await tab.evaluate((b) => getComputedStyle(b, '::before').backgroundColor), await page.evaluate(() => { const p = document.body.appendChild(document.createElement('i')); p.style.color = 'var(--bg-sunk)'; const c = getComputedStyle(p).color; p.remove(); return c })), `${side}: its mark is easy to see`).toBeGreaterThanOrEqual(3)
      await snap(page, `chat-handle-${side}`)
      await tab.hover()
      await expect.poll(async () => (await boxOf(tab)).width).toBeGreaterThan(40)
      await expect(tab.locator('> *').first()).toHaveCSS('opacity', '1')
      await snap(page, `chat-handle-${side}-hover`)
      await page.mouse.move(500, 300)
      await expect.poll(async () => (await boxOf(tab)).width).toBeLessThan(20)
      await page.keyboard.press('Shift')
      await tab.focus()
      await expect.poll(async () => (await boxOf(tab)).width).toBeGreaterThan(40)
    }
  } finally { await call(e, 'PUT', '/api/settings', before) }
})

test('a right-click menu shows every row, opens its second level on hover and closes it on the next row', async ({ page, env }) => {
  await openBot(page, env as unknown as Env)
  await page.locator(`.rail-bot[data-id="${(env as unknown as Env).throwaway}"]`).click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await menu.waitFor()
  const h = await menu.evaluate((m) => { const s = [m, ...m.querySelectorAll('*')].find((x) => /auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1); return s ? [s.scrollHeight, s.clientHeight] : null })
  expect(h, 'no row is hidden below the edge').toBeNull()
  const sub = page.getByRole('menu', { name: 'Crews' })
  await page.getByRole('menuitem', { name: 'Crews', exact: true }).hover()
  await expect(sub).toBeVisible()
  await snap(page, 'menu-second-level')
  await page.getByRole('menuitem', { name: 'Bot settings' }).hover()
  await expect(sub).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Crews', exact: true }).hover()
  await page.keyboard.press('ArrowRight')
  await expect(sub.locator('[role^=menuitem]').first()).toBeFocused()
})

test('a tab card puts its title, address and place under each other', async ({ page, env }) => {
  const title = 'Trains from Harbour Street to the North Quay, summer timetable with every stop and the last boat home'
  const srv = createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>${title}</title><h1>Trains</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    await openBot(page, env as unknown as Env)
    await openNewTab(page)
    await gotoUrl(page, `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`)
    const tab = page.locator('.top-rail .bs-tab', { hasText: 'Trains from' }).first()
    await tab.waitFor()
    await dismissAddress(page)
    await page.mouse.move(400, 400)
    await tab.hover()
    const card = page.locator('.ui-tip-card')
    await expect(card).toBeVisible()
    const rows = await card.locator('> *').evaluateAll((l) => l.map((x) => { const r = x.getBoundingClientRect(); return { x: Math.round(r.x), top: Math.round(r.top), bottom: Math.round(r.bottom) } }))
    expect(rows.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < rows.length; i++) { expect(rows[i]!.top).toBeGreaterThanOrEqual(rows[i - 1]!.bottom - 1); expect(rows[i]!.x).toBe(rows[0]!.x) }
    await snap(page, 'tab-card')
    await page.mouse.move(400, 400)
  } finally { srv.closeAllConnections(); srv.close() }
})

test('a focused search field shows its ring; the dots of a More button can be seen; a file\'s list of Bots waits for a click', async ({ page, env }) => {
  const e = env as unknown as Env
  await call(e, 'POST', '/api/files', { agentId: e.throwaway, path: `shared-check-${Date.now()}.md`, text: '# Check\n' })
  await openBot(page, e)
  await setLayout(page, 'full')
  const lib = await openStagePanel(page, 'Library')
  await lib.getByRole('radio', { name: 'List' }).click()
  const row = lib.locator('.lib-lrow', { hasText: 'shared-check-' }).first()
  await row.waitFor()
  expect(await row.getByRole('button', { name: /^More/ }).locator('svg').evaluate((s) => parseFloat(s.getAttribute('stroke-width')!) * (s.getBoundingClientRect().width / 16)), 'each dot is at least 2px wide').toBeGreaterThanOrEqual(2)
  const search = lib.getByRole('searchbox', { name: 'Search library' })
  await search.focus()
  const ring = await search.evaluate((x) => { const c = getComputedStyle(x); return { style: c.outlineStyle, width: parseFloat(c.outlineWidth), color: c.outlineColor, page: getComputedStyle(document.documentElement).getPropertyValue('--bg') } })
  expect(ring.style).toBe('solid'); expect(ring.width).toBeGreaterThanOrEqual(3)
  expect(await contrast(page, ring.color, ring.page), 'the ring reads on the page').toBeGreaterThanOrEqual(3)
  await snap(page, 'search-focused')

  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  const dialog = page.getByRole('dialog'), list = page.locator('[data-ui-layer][role=listbox], [data-ui-layer] [role=listbox]')
  await dialog.waitFor()
  await page.waitForTimeout(500)
  await expect(list, 'nothing opens by itself').toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Move', exact: true })).toBeVisible()
  const field = dialog.getByRole('combobox').first()
  await field.click()
  await expect(list).toBeVisible()
  await page.waitForTimeout(300)
  const f = await field.evaluate((x) => { const r = x.getBoundingClientRect(); return { x: r.x, width: r.width } }), l = await list.evaluate((x) => { const r = (x.closest('[data-ui-layer]') ?? x).getBoundingClientRect(); return { x: r.x, width: r.width, height: r.height } })
  expect(Math.abs(l.x - f.x)).toBeLessThanOrEqual(1); expect(Math.abs(l.width - f.width)).toBeLessThanOrEqual(1); expect(l.height).toBeLessThanOrEqual(281)
  await snap(page, 'move-list')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('filters sit side by side above the list, not one to a line', async ({ page, env }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'half of a small window has room for two')
  await stubApi(page, /^\/api\/pulls$/, () => ({ json: { me: 'me', review: [], authored: [], others: [] } }))
  await openBot(page, env as unknown as Env)
  await openSessions(page)
  await page.locator('.stage-item:not(.kept)').getByTestId('sessions-open-pulls').click()
  const bars = page.getByTestId('pulls-page').first().locator('.pr-bar')
  await expect(bars).toHaveCount(2)
  await setLayout(page, 'full')
  await expect.poll(async () => (await boxOf(bars.nth(1))).height).toBeLessThanOrEqual(80)
  const w = await bars.nth(1).locator('> .ui-select').evaluateAll((l) => l.map((x) => x.getBoundingClientRect().width))
  expect(w.length).toBeGreaterThan(3)
  for (const x of w) expect(x).toBeLessThanOrEqual(240)
  await snap(page, 'filters')
})

test('Settings: dropdowns share one width and one arrow, folds are tall enough and answer the pointer', async ({ page }) => {
  const answers = async (l: Locator) => {
    const look = () => l.evaluate((x) => { const c = getComputedStyle(x); return c.backgroundColor + c.color })
    await page.mouse.move(2, 2); await page.waitForTimeout(250); const a = await look()
    await l.hover(); await expect.poll(look).not.toBe(a)
  }
  await openSettingsPage(page, 'voice')
  const boxes = page.locator('.settings-page .set-row-control > .ui-select:only-child:visible')
  await boxes.first().waitFor()
  const w = await boxes.evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().width)))
  expect(w.length).toBeGreaterThan(2); expect(new Set(w).size, w.join(' ')).toBe(1)
  await snap(page, 'settings-dropdowns')
  await answers(boxes.first())
  await openSettingsPage(page, 'browser')
  const native = page.locator('.settings-page select:visible').first()
  expect(await native.evaluate((x) => [getComputedStyle(x).appearance, getComputedStyle(x).backgroundImage.startsWith('url("data:image/svg+xml')])).toEqual(['none', true])
  const more = page.locator('.settings-page .more-toggle:visible').first()
  expect((await boxOf(more)).height).toBeGreaterThanOrEqual(24)
  await answers(more)
  await openSettingsPage(page, 'about')
  const fold = page.locator('.settings-page summary:visible').first()
  expect((await boxOf(fold)).height).toBeGreaterThanOrEqual(24)
  expect(await fold.evaluate((x) => [getComputedStyle(x).listStyleType, getComputedStyle(x, '::after').width])).toEqual(['none', '11px'])
  await answers(fold)
})

test('an opened Bot message sits under its own row, at full width', async ({ page }) => {
  const x = (i: number) => ({ id: `e${i}`, kind: 'message', from: 'gone-a', to: 'gone-b', text: 'Could you check whether the invoice from November was paid? They are asking again.', replyTo: true, hop: 1, status: 'replied', at: Date.now() - i * 60_000, fromChat: 'gone-a', replyText: 'Paid.', repliedAt: Date.now() })
  await stubApi(page, /^\/api\/exchanges$/, () => ({ json: { exchanges: [x(1), x(2), x(3)], muted: [] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await devOn(page)
  await openSettingsPage(page, 'safety'); await openFolds(page)
  const rows = page.locator('.bm .bm-list.plain > li')
  await expect(rows).toHaveCount(3)
  const main = rows.first().locator('.bm-main')
  await main.click()
  await expect(main).toHaveAttribute('aria-expanded', 'true')
  await rows.first().scrollIntoViewIfNeeded()
  const [m, r, next] = [await boxOf(main), await boxOf(rows.first()), await boxOf(rows.nth(1))]
  expect(m.width).toBeGreaterThan(r.width * 0.9); expect(m.height, 'words, not one letter to a line').toBeLessThan(200); expect(next.y).toBeGreaterThanOrEqual(r.y + r.height - 1)
  await snap(page, 'bot-messages')
})

test('lists in a dialog line up with its title', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('>New crew')
  await page.getByRole('option', { name: /^New crew/ }).first().click()
  const d = page.getByRole('dialog', { name: 'New crew' })
  await d.waitFor()
  await expect(d).not.toHaveClass(/(^| )md( |$)/)
  for (const pad of await d.locator('ul').evaluateAll((l) => l.map((x) => parseFloat(getComputedStyle(x).paddingLeft)))) expect(pad).toBeLessThan(24)
  await snap(page, 'dialog')
  await page.keyboard.press('Escape')
})
