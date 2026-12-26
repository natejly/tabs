import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { deleteBotsItCreates, expect, test } from '../fixtures'
import { gotoUrl, openNewTab, toggleFull } from '../stage'

// Option K: one toolbar row (pins, back/forward, the active tab as the address field, chips, +, Hand to the Bot, more, full screen, layout) and a calm New tab. Local fixture pages only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/toolbar-v2'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Fixture ${req.url}</title><body style="margin:0;font:20px sans-serif;background:#fff;color:#222"><h1>${req.url}</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('one toolbar row: no Open, no count, the address in the active tab, icon-only Hand to the Bot, a menu, a chevron when tabs overflow; a calm New tab', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')

  // The New tab: the chip says "New tab", the big box is in the body (48px, no hint line), rows are 36px
  await openNewTab(page)
  const body = page.getByTestId('newtab')
  await expect(rail.locator('.bs-tab[data-kind="newtab"]')).toContainText('New tab')
  await expect(rail.locator('.bs-tab[data-kind="web"].on')).toHaveCount(0)
  const col = (await body.locator('.ntp-col').boundingBox())!
  expect(col.width).toBeLessThanOrEqual(600.5)
  expect((await body.getByTestId('omnibox').boundingBox())!.height).toBe(48)
  await expect(body.locator('.ntp-keys')).toHaveCount(0)
  await expect(body.getByRole('combobox')).toHaveAttribute('placeholder', /^Search .* or type a URL$/)
  await expect(body.locator('.ntp-head h3', { hasText: /^[A-Z]+$/ })).toHaveCount(0) // sentence case
  const row = body.locator('.ntp-row').first()
  if (await row.count()) expect((await row.boundingBox())!.height).toBe(36)
  await shot('newtab')
  if (vp.width > 1000) { await toggleFull(page); await page.waitForTimeout(400); await shot('newtab-full'); await toggleFull(page) }

  // A page: pins, back/forward, the address in the active tab, + , Hand, more, full screen, layout. No "+ Open", no "N ▾".
  const f = body.getByRole('combobox'); await f.fill(`${base}/one`); await f.press('Enter')
  await expect(rail.locator('.bs-tab[data-kind="web"].on')).toBeVisible()
  await expect(page.getByTestId('omnibox').last()).toContainText('127.0.0.1')
  await expect(rail.getByTestId('new-tab-btn')).toHaveCount(1) // the one + new-tab control, in the strip after the last chip (f1349f449)
  await expect(rail.locator('.bs-new')).toHaveCount(0)
  await expect(rail.locator('.sw-btn')).toHaveCount(0)
  await expect(page.locator('.wtb').getByRole('button', { name: 'Back' })).toBeVisible()
  await expect(page.locator('.wtb').getByRole('button', { name: 'Forward' })).toBeVisible()
  await expect(rail.getByRole('button', { name: 'Reload' })).toHaveCount(0) // reload is ⌘R and in the ⋯ menu, not in the tab
  await expect(page.locator('.web-bar')).toHaveCount(0) // no second row in the panel
  await expect(rail.locator('.bs-tab[data-kind="web"].on')).not.toContainText('your logins')
  const more = rail.getByRole('button', { name: 'More' })
  await more.click()
  expect(await more.evaluate((e) => e.matches(':focus-visible'))).toBe(false) // a mouse click draws no focus rectangle
  for (const n of ['Find in page', 'Open in Chrome', 'Passwords and sign-ins', 'Save and share', 'More tools']) await expect(page.getByRole('menuitem', { name: n })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Reload' })).toHaveCount(0) // a toolbar button, not a menu row
  await expect(page.locator('.wtb').getByRole('button', { name: 'Reload' })).toBeVisible()
  for (const [group, items] of [['Passwords and sign-ins', ['Import sign-ins…']], ['Save and share', ['Copy link']], ['More tools', ['Inspect']]] as const) {
    await page.getByRole('menuitem', { name: group }).click()
    for (const n of items) await expect(page.getByRole('menuitem', { name: n })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await more.click() // close with the mouse: no focus rectangle drawn
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await more.evaluate((e) => e.matches(':focus-visible'))).toBe(false)
  await page.mouse.move(400, 500) // off the field (not over the page: synthetic mouse events never reach a webview, so its hover would stick): the active chip's × stays shown (the strip's contrast rework, f1349f449)
  expect(await rail.locator('.bs-tab[data-kind="web"].on .bs-x').evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  await rail.locator('.bs-tab[data-kind="web"].on').hover()
  expect(await rail.locator('.bs-tab[data-kind="web"].on .bs-x').evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  await page.mouse.move(400, 500)
  await page.waitForTimeout(400) // the × fades out
  await shot('page')
  if (vp.width > 1000) { await toggleFull(page); await page.waitForTimeout(400); await shot('page-full'); await toggleFull(page) }

  // Many tabs: the others shrink to chips; past that, the strip scrolls
  for (let i = 2; i <= 16; i++) {
    await openNewTab(page) // blurs a page that holds focus first
    const g = page.getByTestId('newtab').getByRole('combobox'); await g.fill(`${base}/page-${i}`); await g.press('Enter')
    await expect(page.getByTestId('omnibox').last()).toContainText('127.0.0.1')
  }
  await expect(rail.getByRole('button', { name: 'All tabs' })).toHaveCount(0) // no overflow chevron: the strip scrolls
  // The right group never gives way to the tabs, at any width: Hand to, ⋯, full screen and the layout control are visible, inside the window and not covered (the chips shrink and overflow instead).
  for (const c of [rail.getByRole('button', { name: 'More' }), rail.locator('.tr-layout').first()]) {
    await expect(c).toBeVisible()
    const b = (await c.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(vp.width); expect(b.width).toBeGreaterThan(0)
    await c.click({ trial: true })
  }
  await shot('right-group')
  await shot('overflow')
  void gotoUrl
})

// ---- the New tab populated the way the K mock is: favorites with icons, Library files, a Bot's screen and two coding sessions, Recent ----
const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer): Buffer => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
/** A solid-colour 32x32 PNG (hex), the fixture's favicon. */
const png = (r: number, g: number, b: number): string => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(32, 0); ihdr.writeUInt32BE(32, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 32 }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 32 }, () => row)))), chunk('IEND', Buffer.alloc(0))]).toString('hex')
}
const FX = join(process.cwd(), 'e2e', 'chrome-fixture', 'Default')
const WIN = 11_644_473_600
const usec = (msAgo: number) => Math.round((Date.now() / 1000 - msAgo / 1000 + WIN) * 1_000_000)
const sqlite = (db: string, q: string) => execFileSync('/usr/bin/sqlite3', [db], { input: q })

deleteBotsItCreates()
test('populated New tab: favorites with icons, Library preview tiles with Show library, the Bot\'s screen (Live), the running session, no Recent; 36px rows', async ({ page, env, theme, size: vp }) => {
  test.skip(process.platform !== 'darwin', 'the Chrome reader runs /usr/bin/sqlite3 on macOS')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const sites: [string, string, [number, number, number]][] = [['Gmail', 'mail.fixture.test', [234, 67, 53]], ['Calendar', 'cal.fixture.test', [66, 133, 244]], ['Canvas', 'canvas.fixture.test', [224, 56, 56]], ['GitHub', 'github.fixture.test', [40, 44, 52]], ['Notion', 'notion.fixture.test', [240, 240, 240]], ['Linear', 'linear.fixture.test', [94, 106, 210]], ['Figma', 'figma.fixture.test', [242, 78, 30]], ['YouTube', 'youtube.fixture.test', [255, 0, 0]]]
  rmSync(FX, { recursive: true, force: true }); mkdirSync(FX, { recursive: true })
  try {
    writeFileSync(join(FX, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: sites.map(([name, host]) => ({ type: 'url', name, url: `https://${host}/`, date_added: '0' })) } } }))
    const hist: [string, string][] = [['mail.fixture.test/u/0/#inbox', 'Inbox - Gmail'], ['canvas.fixture.test/courses/488', 'CPSC 488 - Canvas'], ['github.fixture.test/pull/899', 'Pull request #899 - GitHub'], ['notion.fixture.test/trip', 'Trip plan - Notion'], ['booking.fixture.test/lisbon', 'Booking.com: Lisbon']]
    sqlite(join(FX, 'History'), `CREATE TABLE urls(url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER);` + hist.map(([u, t], i) => `INSERT INTO urls VALUES('https://${u}','${t}',2,${usec((i + 1) * 60_000)});`).join(''))
    sqlite(join(FX, 'Favicons'), `CREATE TABLE icon_mapping(id INTEGER PRIMARY KEY, page_url TEXT, icon_id INTEGER); CREATE TABLE favicon_bitmaps(id INTEGER PRIMARY KEY, icon_id INTEGER, width INTEGER, image_data BLOB);` + sites.map(([, host, c], i) => `INSERT INTO icon_mapping VALUES(${i + 1},'https://${host}/',${i + 1}); INSERT INTO favicon_bitmaps VALUES(${i + 1},${i + 1},32,X'${png(...c)}');`).join(''))
    // Its own Bot: the Throwaway's library holds files other specs left in the shared worker, and the New tab lists the open Bot's files only.
    const libBot = (await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Toolbar Library Bot' }) })).json()) as { id: string }
    await fetch(`${env.url}/api/agents/${libBot.id}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ plugins: ['computer'] }) }) // a Bot with a computer, as the seeded ones (the screen row)
    for (const [name, text] of [['Lisbon plan.md', '# b'], ['Expenses.csv', 'a,b\n1,2'], ['CPSC 488 notes.md', '# d'], ['fixtures.json', '{}'], ['Solutions to 5.1 and 5.2.html', '<title>Solutions</title><p>a</p>']]) await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: libBot.id, name, text }) })
    await page.addInitScript((agentId) => {
      const w = window as unknown as { __k?: boolean }; if (w.__k) return; w.__k = true
      const orig = window.fetch.bind(window)
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
      const task = (id: string, title: string, status: string, ago: number) => ({ id: `t-${id}`, agentId, kind: 'cli', title, status, handle: `claude-code:${id}`, cwd: '/work/checkout', startedAt: Date.now() - ago })
      window.fetch = async (input, init) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const path = new URL(u, location.href).pathname
        if (path === '/api/tasks') return json([...(await (await orig(input, init)).json() as unknown[]), task('run', 'Fix checkout', 'running', 60_000), task('done', 'Fix flaky login test', 'done', 7_200_000)])
        if (path === '/api/coding/terminals') return json([])
        return orig(input, init)
      }
    }, libBot.id)
    await page.reload(); await page.locator('.rail').waitFor()
    await page.evaluate(() => (window as any).desktop.chromeOwner.clearHistory()) // the pages the earlier test visited are not the fixture's
    expect((await page.evaluate(() => (window as any).desktop.chromeOwner.run('Default', { cookies: false, passwords: false, bookmarks: true, history: true }))).ok).toBe(true)
    await page.locator(`.rail-bot[data-id="${libBot.id}"]`).click()
    await openNewTab(page)
    const body = page.getByTestId('newtab')
    await expect(body.locator('section[aria-label="Bookmarks"]')).toHaveCount(0) // no Bookmarks group on the New tab any more
    await expect(body.locator('section[aria-label="Library"] .ntp-head-btn')).toHaveText('Library')
    await expect(body.locator('section[aria-label="Library"] .ntp-prev')).toHaveCount(4) // one row of the newest, of this Bot's own five files (the New tab lists the open Bot's, #1238)
    await expect(lib.filter({ hasText: 'Solutions to 5.1 and 5.2' }).locator('.truncate')).toHaveText('Solutions to 5.1 and 5.2')
    const lib = body.locator('section[aria-label="Library"] .ntp-prev')
    await expect(lib.filter({ hasText: 'CPSC 488 notes' }).locator('.truncate')).toHaveText('CPSC 488 notes') // a document loses its extension
    await expect(lib.filter({ hasText: 'fixtures.json' }).locator('.truncate')).toHaveText('fixtures.json') // code and data keep it
    const running = body.locator('section[aria-label="Running now"] .ntp-row', { hasText: 'Fix checkout' })
    await expect(running.locator('.spinner')).toBeVisible() // Running: a spinner
    await expect(running.locator('.ntp-age')).toHaveText('Running')
    await expect(body.getByText('Fix flaky login test')).toHaveCount(0) // finished sessions are history, not "running now"
    await expect(body.getByTestId('ntp-start-coding')).toBeVisible() // the Coding tile
    await expect(body.getByRole('option', { name: /'s computer, Live$/ })).toBeVisible() // the Bot's screen is a tile with a green dot
    await expect(body.locator('.ntp-tile-live')).toBeVisible()
    await expect(body.locator('section[aria-label="Recent"]')).toHaveCount(0) // no Recent group any more (bc9428ac3); the sessions are the Computer rows above
    for (const r of await body.locator('.ntp-row').all()) { const b = (await r.boundingBox())!; expect(b.height).toBe(36); expect(await r.evaluate((e) => getComputedStyle(e).fontSize)).toBe('15px') }
    await page.mouse.move(1, 1)
    await shot('newtab-populated')
    if (vp.width > 1000) { await toggleFull(page); await page.waitForTimeout(400); await shot('newtab-populated-full'); await toggleFull(page) }
    await page.evaluate(() => (window as any).desktop.chromeOwner.removeAll())
  } finally { rmSync(FX, { recursive: true, force: true }) }
  function shot(n: string) { return page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` }) }
})
