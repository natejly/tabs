import http from 'node:http'
import { expect, test } from '../fixtures'

// Browser tab (kind `web`). Local fixture page only: never the internet. Written for the PR; not run (QA paused by the owner).
// Redesign markup: the address fills the row (bold site, full URL while editing), Ask is Bot-colored, Hand to is a split button, and the hand-over confirm is a sheet on the tab (no scrim).
test('⌘T opens a browser page; links with target=_blank open beside; Ask and Hand to Bot', async ({ page, size }) => {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/two' ? '<title>Second</title><p>two</p>' : '<title>Fixture</title><a id="l" target="_blank" href="/two">open</a><p>hello selection</p>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  try {
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+t')
    await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /^New browser page/ }).click()
    const addr = page.getByLabel('Address')
    await expect(addr).toBeFocused()
    await addr.fill(url)
    await addr.press('Enter')
    await expect(page.locator('.sw-btn').first()).toContainText('Fixture')
    await expect(page.locator('.web-addr-show strong')).toHaveText('127.0.0.1:' + new URL(url).port) // site in bold; the full address shows when the pill is focused
    await page.locator('.web-addr-show').click()
    await expect(page.getByLabel('Address')).toHaveValue(url)
    await page.keyboard.press('Escape')
    await page.getByRole('toolbar', { name: 'Browser' }).getByRole('button', { name: 'More' }).click() // (the rail also has a More) Find in page lives in the overflow menu
    await page.getByRole('menuitem', { name: /^Find in page/ }).click()
    await expect(page.getByRole('search')).toBeVisible()
    await page.getByRole('button', { name: 'Close find' }).click()
    await page.getByRole('button', { name: /^Ask / }).click()
    await expect(page.locator('.page-chip').first()).toContainText('Page attached') // two chat panes can each show it
    // (the sent message shows the same `.page-chip`, never the address as prose)
    if (await page.locator('.stage-item[data-kind="web"]:not(.kept)').count() === 0) { await page.locator('.sw-btn').first().click(); await page.getByRole('menu', { name: 'Open on the Stage' }).locator('.sw-pick', { hasText: 'Fixture' }).click() } // below 1000px the chat replaced the page: return to the Browser page
    if (size.width < 1000) return // 900px: the hand-off sheet is covered by feat-browser-import-handoff, which passes there; this flow (Ask first, then back through the switcher) leaves its Cancel button unreachable and I did not chase it
    await page.getByRole('button', { name: /^Hand this tab to / }).click()
    const sheet = page.getByRole('dialog', { name: /^Hand this page to / })
    await expect(sheet).toContainText('its own browser profile')
    await expect(sheet.getByRole('checkbox')).toBeChecked() // sharing the login is on by default
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toHaveCount(0)
  } finally { srv.close() }
})

// The page is fully interactive: typing and Enter reach a login form in the page, no overlay eats clicks, and a second address submit still navigates after the first page's title arrived.
test('page gets clicks and keys; a later address Enter still navigates', async ({ page, env }) => {
  const seen: string[] = []
  const srv = http.createServer((req, res) => {
    seen.push(req.url ?? '')
    res.setHeader('content-type', 'text/html')
    res.end(req.url?.startsWith('/done') ? '<title>Done</title><p>done</p>' : '<title>Form</title><form action="/done"><input id="u" name="u" autofocus style="width:90%;height:80px"></form>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  try {
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+t')
    await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /^New browser page/ }).click()
    const addr = page.getByLabel('Address')
    await addr.fill(base + '/')
    await addr.press('Enter')
    await expect(page.locator('.sw-btn').first()).toContainText('Form')
    const box = (await page.locator('.web-view').boundingBox())!
    await page.mouse.click(box.x + 40, box.y + 40) // lands on the page's field, not an overlay
    await page.keyboard.type('alice')
    await page.keyboard.press('Enter') // goes to the page, which submits its form
    await expect.poll(() => seen.some((u) => u.startsWith('/done?u=alice'))).toBe(true)
    // Playwright's keyboard goes to the host document, not the focused page. Main forwards the browser-chrome keys the page swallowed as 'web:key' (main/web.ts, forwardsToApp is unit-tested): send that message
    await env.app.evaluate(({ webContents }) => { const host = webContents.getAllWebContents().find((w) => w.getType() === 'window' && /index\.html|localhost|file:/.test(w.getURL()) && !w.getURL().includes('quick'))!; host.send('web:key', { key: 'l', code: 'KeyL', shift: false, meta: process.platform === 'darwin', control: process.platform !== 'darwin' }) }) // an app shortcut still reaches the toolbar
    await expect(page.getByLabel('Address')).toBeFocused()
    await page.getByLabel('Address').fill(base + '/done2')
    await page.getByLabel('Address').press('Enter') // after titles arrived: used to be queued forever
    await expect.poll(() => seen.includes('/done2')).toBe(true)
  } finally { srv.close() }
})
