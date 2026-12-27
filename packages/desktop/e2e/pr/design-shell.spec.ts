import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, SHOWN_CHAT, setMainSize, stubApi, test } from '../fixtures'
import { dismissAddress, gotoUrl, openNewTab, openStagePanel, setLayout } from '../stage'
import { shotPath } from '../shot'

/** The app's frame, measured: nothing covers a button, names can be read, rows keep their height, and what the pointer is on answers. Every test sets up its own state. */
const TITLES: Record<string, string> = { mail: 'Inbox (12) - Mail', flights: 'Flights from San Francisco to Lisbon, 14 to 22 March 2027', wiki: 'Lisbon - Wikipedia', recipe: 'Slow roasted tomato pasta', cal: 'Calendar', map: 'Map of Alfama and Baixa', bank: 'Statement October 2026', news: 'Morning briefing', desk: 'Standing desk, walnut', film: 'Films this week', trams: 'Tram times' }
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => { const p = (req.url ?? '/').slice(1); res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>${TITLES[p] ?? p}</title><h1>${TITLES[p] ?? p}</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

type Env = { url: string; token: string }
type BotRow = { id: string; name: string; isMain?: boolean; hidden?: boolean; archived?: boolean; kind?: string }
const call = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(r.ok, `${method} ${path}`).toBe(true)
  return r.json().catch(() => undefined)
}
const bots = async (env: Env) => ((await call(env, 'GET', '/api/agents')) as BotRow[]).filter((b) => (b.kind ?? 'bot') === 'bot' && !b.archived && !b.hidden && !b.isMain)
/** The Bot's chat alone on the page. Its own message box is up before the next step, so a new tab opens in this Bot's tabs and not in the last one's. */
const openBot = async (page: Page, bot: BotRow) => {
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click()
  await setLayout(page, 'hidden')
  await expect(page.locator(`${SHOWN_CHAT} .composer textarea`).first()).toHaveAttribute('aria-description', `Message ${bot.name}`)
}
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
const web = async (page: Page, name: string) => {
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/${name}`)
  await page.locator('.top-rail .bs-tab', { hasText: TITLES[name]!.slice(0, 16) }).first().waitFor()
  await dismissAddress(page); await blur(page)
}
/** What a press at the element's middle would land on is the element itself. */
const hits = (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })
const mid = (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
const row = (menu: Locator, name: string) => menu.locator('.bs-menu-item > .truncate').filter({ hasText: new RegExp(`^${name}$`) })
const shot = async (page: Page, name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: shotPath('design-shell', `${name}-${test.info().project.name}.png`) }) } // once menus and tabs have settled

test('Stopped is a row above the chat and the tabs: Resume can be pressed in every layout', async ({ page, env }) => {
  await openBot(page, (await bots(env))[0]!)
  await openNewTab(page)
  await call(env, 'POST', '/api/stop-all')
  try {
    const banner = page.locator('.halted-banner'), resume = banner.getByRole('button', { name: 'Resume' })
    for (const layout of ['split', 'full', 'hidden'] as const) {
      await setLayout(page, layout)
      await expect(resume).toBeVisible()
      await expect.poll(() => hits(resume), { message: `${layout}: nothing lies over Resume` }).toBe(true)
      const b = (await banner.boundingBox())!, below = (await page.locator('.chat-stage').first().boundingBox())!
      expect(below.y, `${layout}: the chat and the tabs start under it`).toBeGreaterThanOrEqual(b.y + b.height - 1)
      await shot(page, `stopped-${layout}`)
    }
  } finally { await call(env, 'POST', '/api/resume') }
  await expect(page.locator('.halted-banner')).toHaveCount(0)
})

test('a tab\'s menu keeps its rows in a short window, and Hand to opens its own page', async ({ page, env }) => {
  const [me, other] = await bots(env)
  await openBot(page, me!)
  await web(page, 'mail')
  await setMainSize(env.app, page, 900, 600)
  await expect.poll(() => page.evaluate(() => innerHeight)).toBe(600)
  await page.locator('.top-rail .bs-tab', { hasText: 'Inbox' }).click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Tab menu' })
  await expect(menu).toBeVisible()
  const rows = await menu.getByRole('menuitem').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().height)))
  expect([...new Set(rows)], 'every row is 32px tall').toEqual([32])
  const box = (await menu.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(600)
  await expect(row(menu, other!.name)).toHaveCount(0) // no list of Bots in the first page
  await shot(page, 'tab-menu')
  await menu.getByRole('menuitem', { name: 'Hand to…' }).click()
  const hand = page.getByRole('menu', { name: 'Hand to' })
  await expect(row(hand, other!.name)).toHaveCount(1)
  await expect(row(hand, me!.name)).toHaveCount(0) // not the Bot that already holds the tab
  expect(await hand.getByRole('menuitem').first().evaluate((e) => e === document.activeElement), 'the second page takes the keyboard').toBe(true)
  await shot(page, 'tab-menu-hand')
  await page.keyboard.press('Escape')
})

test('the quick entry window names the Bot that gets the message', async ({ page, env }) => {
  await page.locator('.rail-bot').first().waitFor()
  const quick = env.app.windows().find((w) => w.url().includes('#/quick'))!
  await expect(quick.locator('.quick-bot-name')).not.toBeEmpty()
  const m = await quick.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const pill = r('.quick-bot'), name = r('.quick-bot-name'), face = r('.quick-bot > span'), arrow = r('.quick-bot > svg')
    return { row: face.right <= name.left && name.right <= arrow.left, inside: name.top >= pill.top && name.bottom <= pill.bottom, name: name.height, arrow: arrow.height }
  })
  expect(m.row, 'face, name, arrow, side by side').toBe(true)
  expect(m.inside).toBe(true)
  expect(m.name).toBeGreaterThanOrEqual(14)
  expect(m.arrow).toBeGreaterThanOrEqual(10)
  await quick.screenshot({ path: shotPath('design-shell', `quick-${test.info().project.name}.png`) })
})

test('New tab: typed rows show whole letters, and Customize lies over nothing', async ({ page, env }) => {
  await openBot(page, (await bots(env))[0]!)
  await openNewTab(page)
  await expect(page.locator('.ntp-col')).toBeVisible()
  const cust = page.getByTestId('ntp-customize')
  const over = () => page.evaluate(() => { const a = document.querySelector('[data-testid="ntp-customize"]')!.getBoundingClientRect(), b = document.querySelector('.ntp-col')!.getBoundingClientRect(); return b.bottom - a.top })
  expect(await over(), 'the page ends above the button').toBeLessThanOrEqual(0)
  await expect.poll(async () => { await cust.scrollIntoViewIfNeeded(); return hits(cust) }).toBe(true) // the Library loads in above it
  expect(await over()).toBeLessThanOrEqual(0)
  await page.getByTestId('newtab').getByRole('combobox').fill('/')
  const name = page.locator('.ab-drop .ntp-text > .truncate:first-child')
  await expect(name.first()).toBeVisible()
  expect(await name.evaluateAll((l) => l.filter((e) => e.scrollHeight > e.clientHeight).map((e) => e.textContent))).toEqual([])
  await shot(page, 'newtab-typed')
})

test('the rail and the Bot name answer the pointer; unread is a clear dot; held-key hints sit on their own buttons', async ({ page, env }) => {
  const list = await bots(env), [me, unread] = list
  await call(env, 'PATCH', `/api/agents/${unread!.id}`, { markedUnread: true })
  try {
    await openBot(page, me!)
    const tile = page.locator(`.rail-bot[data-id="${unread!.id}"]`), dot = tile.locator('.rail-count.dot')
    await expect(dot).toBeVisible()
    const d = await dot.evaluate((e) => { const p = document.createElement('i'); p.style.background = 'var(--accent)'; document.body.append(p); const accent = getComputedStyle(p).backgroundColor; p.remove(); const a = e.getBoundingClientRect(), b = e.parentElement!.getBoundingClientRect(); return { accent, bg: getComputedStyle(e).backgroundColor, inside: a.right <= b.right && a.top >= b.top } })
    expect(d.bg).toBe(d.accent)
    expect(d.inside, 'the dot is on its tile, not off its corner').toBe(true)

    const fill = (l: Locator) => l.evaluate((e) => { const c = getComputedStyle(e); return `${c.backgroundColor} ${c.backgroundImage}` })
    const crew = page.locator('.rail-folder .crew-ava').first()
    for (const [what, l] of [['a Bot tile', tile], ['the Bot name', page.locator('.top-rail .chat-id').first()], ...(await crew.count() ? [['a crew tile', crew] as const] : [])] as const) {
      await page.mouse.move(700, 400)
      const rest = await fill(l)
      await l.hover()
      await expect.poll(() => fill(l), { message: `${what} fills under the pointer` }).not.toBe(rest)
    }
    await shot(page, 'rail-hover')

    // A short window scrolls the rail: a Bot out of view gives no hint, so none lands on the foot's buttons.
    await setMainSize(env.app, page, 900, 600)
    await expect.poll(() => page.evaluate(() => innerHeight)).toBe(600)
    await blur(page); await page.mouse.move(500, 300)
    await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
    await expect(page.locator('.kbd-hints kbd').first()).toBeVisible()
    const stray = await page.evaluate(() => {
      const shown = [...document.querySelectorAll<HTMLElement>('[data-shortcut]')].filter((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 4)) }).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.right - 4)},${Math.round(r.bottom - 4)}` })
      return [...document.querySelectorAll<HTMLElement>('.kbd-hints kbd')].filter((k) => !shown.includes(`${Math.round(parseFloat(k.style.left))},${Math.round(parseFloat(k.style.top))}`)).map((k) => k.textContent)
    })
    await shot(page, 'hints')
    await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
    expect(stray, 'hints with no button of their own in view').toEqual([])
  } finally { await call(env, 'PATCH', `/api/agents/${unread!.id}`, { markedUnread: false }) }
})

test('hidden Bots: the tile says how many more', async ({ page, env }) => {
  const last = (await bots(env)).at(-1)!
  await call(env, 'PATCH', `/api/agents/${last.id}`, { hidden: true })
  try {
    await page.reload(); await page.locator('.rail-bot').first().waitFor()
    await expect(page.locator('.rail-bench[data-id="hidden"]')).toHaveText(/^\+\d+$/)
  } finally { await call(env, 'PATCH', `/api/agents/${last.id}`, { hidden: false }) }
})

test('many tabs: the current one keeps its name, a split shrinks with the rest, and Search tabs finds them all', async ({ page, env }) => {
  test.setTimeout(180_000)
  await openBot(page, (await bots(env))[0]!)
  const pages = Object.keys(TITLES)
  for (const n of pages) await web(page, n)
  const width = (l: Locator) => l.evaluate((e) => e.getBoundingClientRect().width)
  const on = page.locator('.top-rail .bs-tab.on')
  expect(await width(on)).toBeGreaterThanOrEqual(120)
  await expect(on.locator('.bs-title')).toBeVisible()
  await shot(page, 'tabs-many')

  // Two tabs in one split: with room the pair is as wide as two tabs; crowded, it gives way like them.
  const wide = page.viewportSize()?.width ?? await page.evaluate(() => innerWidth)
  if (wide > 1000) {
    await page.locator('.top-rail .bs-tab', { hasText: TITLES.news! }).evaluate((e) => (e.querySelector('.bs-body') as HTMLElement).click())
    await page.locator('.top-rail .bs-tab.on').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split with previous tab' }).click()
    const group = page.getByTestId('split-group')
    await expect(group.locator('.bs-tab')).toHaveCount(2)
    expect(await width(group), 'a crowded split').toBeLessThan(300)
    await shot(page, 'split-crowded')
    expect(await width(group.locator('.bs-tab.on'))).toBeGreaterThanOrEqual(120)
    await page.locator('.top-rail .bs-group .bs-tab.on').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Unsplit' }).click()
  }

  await openStagePanel(page, 'Details')
  await page.getByTestId('tab-search-btn').click()
  const list = page.getByRole('listbox', { name: 'Open tabs' })
  await expect(list.getByRole('option')).toHaveCount(await page.locator('.top-rail .bs-tab').count())
  await expect(list.getByRole('option', { name: /^Details/ })).toHaveCount(1)
  const cut = await list.evaluate((l) => { const b = l.getBoundingClientRect().bottom; return [...l.children].map((e) => e.getBoundingClientRect()).filter((r) => r.top < b && r.bottom > b).map((r) => (b - r.top) / r.height) })
  expect(cut.length, 'a row is cut at the end of the list, so it reads as longer').toBe(1)
  expect(cut[0]).toBeGreaterThan(0.3); expect(cut[0]).toBeLessThan(0.7)
  await shot(page, 'tab-search')
  await page.keyboard.press('Escape')
})

test('two or three panes with room: the split\'s tabs show their names', async ({ page, env, size }) => {
  test.skip(size.width < 1000, 'a narrow window has no room for three')
  await openBot(page, (await bots(env))[0]!)
  for (const n of ['mail', 'cal', 'news']) await web(page, n)
  await setLayout(page, 'full')
  await page.locator('.top-rail .bs-tab.on').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with previous tab' }).click()
  const chips = page.getByTestId('split-group').locator('.bs-tab')
  await expect(chips).toHaveCount(2)
  for (const w of await chips.evaluateAll((l) => l.map((e) => e.getBoundingClientRect().width))) expect(w).toBeGreaterThan(200)
  await expect.poll(() => page.getByTestId('split-group').evaluate((g) => { const r = g.getBoundingClientRect(); return [...g.querySelectorAll('.bs-tab')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= r.left && b.right <= r.right }) }), { message: 'both inside the raised plate, once they have slid there' }).toBe(true)
  await shot(page, 'split-room')
})

test('Open anything: Enter on an empty box goes back to work, and its rows and foot keep one line', async ({ page, env }) => {
  const now = Date.now(), bot = (await bots(env))[0]!.id
  const s = (id: string, title: string) => ({ id, agentId: bot, repoId: 'r1', cwd: '/work/app', title, prompt: title, source: 'agent', engine: 'claude-code', model: 'claude-opus-4-5', effort: 'high', branch: 'main', state: 'idle', live: false, files: [], costUsd: 0, turns: 3, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now, lastActivityAt: now })
  await stubApi(page, /^\/api\/claude-code\/sessions$/, ({ method }) => method === 'GET' ? { json: [s('s1', 'Keep the stream open so reconnect after sleep does not drop the last message or any of those before it'), s('s2', 'Tidy the settings page')] } : undefined)
  await page.reload(); await page.locator('.rail-bot').first().waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  const box = page.getByRole('dialog', { name: 'Open anything' }), rows = box.getByRole('option')
  await expect(rows.first()).toContainText('Keep the stream open')
  await expect(box.getByRole('option', { name: /^New Bot/ })).toHaveCount(1)
  const m = await box.evaluate((d) => {
    const li = [...d.querySelectorAll('[role=option]')], r = (e: Element) => e.getBoundingClientRect()
    const foot = [...d.querySelectorAll('.omni-foot > span')].map((e) => Math.round(r(e).top + r(e).height / 2))
    return { icons: new Set(li.map((e) => Math.round(r(e.firstElementChild!).width))).size, caps: [...new Set(li.flatMap((e) => [...e.querySelectorAll('.kbd')].map((k) => Math.round(r(k).width))))].length, hint: r(li[0]!.querySelector('.hint')!).height, foot: Math.max(...foot) - Math.min(...foot), bar: getComputedStyle(li[0]!, '::before').content }
  })
  expect(m.icons, 'a long title squeezes no icon').toBe(1)
  expect(m.caps, 'and no key cap').toBe(1)
  expect(m.hint).toBeLessThan(24)
  expect(m.foot, 'the keys stay on one line').toBeLessThanOrEqual(2)
  expect(m.bar).toBe('none')
  await shot(page, 'palette')
  await page.keyboard.press('Escape')
})

test('the shortcut sheet: one line each, under names that stand out', async ({ page }) => {
  await page.locator('.rail-bot').first().waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Open anything' }).getByRole('combobox').fill('>keyboard shortcuts')
  await page.getByRole('option', { name: /^Keyboard shortcuts/ }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet.locator('.cheat-row').first()).toBeVisible()
  const m = await sheet.evaluate((d) => {
    const num = (e: Element, p: 'fontSize' | 'fontWeight') => parseFloat(getComputedStyle(e)[p])
    const dd = [...d.querySelectorAll('.cheat-row dd')], one = Math.min(...dd.map((e) => e.getBoundingClientRect().height))
    return { long: dd.filter((e) => e.getBoundingClientRect().height > one * 1.5).map((e) => e.textContent), opt: dd.filter((e) => /\bOpt\b|\bMod\b/.test(e.textContent ?? '')).map((e) => e.textContent), head: num(d.querySelector('.cheat-head')!, 'fontSize'), row: num(dd[0]!, 'fontSize'), weight: num(d.querySelector('.cheat-head')!, 'fontWeight') }
  })
  expect(m.long).toEqual([])
  expect(m.opt).toEqual([])
  expect(m.head).toBeGreaterThan(m.row)
  expect(m.weight).toBeGreaterThanOrEqual(600)
  await shot(page, 'shortcut-sheet')
  await page.keyboard.press('Escape')
})

test('the Bot name says what a click shows, and stands over the middle of the chat with the row\'s buttons in line', async ({ page, env }) => {
  await openBot(page, (await bots(env))[0]!)
  const pill = page.locator('.top-rail').getByTestId('chat-identity')
  await expect(pill).toHaveAccessibleName(/details$/)
  const at = await mid(pill), chat = await mid(page.locator('.cs-chat').first())
  expect(Math.abs(at.x - chat.x)).toBeLessThanOrEqual(2)
  const line = await page.locator('.top-rail .stage-open, .top-rail .tr-right .ui-btn').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2 }))
  for (const y of line) expect(Math.abs(y - at.y)).toBeLessThanOrEqual(0.5)
  await shot(page, 'chat-only')
  await openNewTab(page)
  await setLayout(page, 'full')
  await expect(pill).toHaveAccessibleName(/chat$/)
  await pill.hover()
  await expect(page.getByRole('tooltip')).toContainText('Chat')
})

test('no Bots: the message stands in the middle of the window, with no box around it', async ({ page }) => {
  let on = true
  await stubApi(page, /^\/api\/(agents|crews)$/, ({ method, path }) => !on || method !== 'GET' ? undefined : { json: path.endsWith('agents') ? [] : { crews: [], layout: { order: [], pins: [] } } })
  await page.reload()
  const empty = page.locator('.empty-state', { hasText: 'No Bots' })
  await expect(empty).toBeVisible()
  const m = await page.evaluate(() => { const r = (s: string) => document.querySelector(s)!.getBoundingClientRect(), main = r('.main'), a = r('.empty-state .mow'), b = r('.empty-state .ui-btn'); return { off: (a.top + b.bottom) / 2 - (main.top + main.height / 2), borders: ['.empty-state', '.empty-icon'].map((s) => getComputedStyle(document.querySelector(s)!).borderTopWidth) } })
  expect(Math.abs(m.off)).toBeLessThanOrEqual(12)
  expect(m.borders).toEqual(['0px', '0px'])
  await shot(page, 'no-bots')
  on = false
})
