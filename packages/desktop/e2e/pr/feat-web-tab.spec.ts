import http from 'node:http'
import { gotoUrl, attachOpenPage, dismissAddress } from '../stage'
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
    { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
    await gotoUrl(page, url) // a blank page opens the Open box on its own
    await expect(page.locator('.bs-tab', { hasText: 'Fixture' }).first()).toBeVisible()
    await expect(page.getByTestId('omnibox').last().locator('.ab-shown strong')).toContainText('127.0.0.1') // the host in bold; the full address is the field's text once it is focused
    await page.getByTestId('omnibox').last().getByRole('textbox').click()
    await expect(page.getByTestId('omnibox').last().getByRole('textbox')).toHaveValue(url)
    await page.keyboard.press('Escape')
    await page.locator('.top-rail').getByRole('button', { name: 'More' }).click() // Find in page lives in the overflow menu
    await page.getByRole('menuitem', { name: /^Find in page/ }).click()
    await expect(page.getByRole('search')).toBeVisible()
    await page.getByRole('button', { name: 'Close find' }).click()
    await attachOpenPage(page, 'Fixture')
    await expect(page.locator('.page-chip').first()).toContainText('Page attached') // two chat panes can each show it
    // (the sent message shows the same `.page-chip`, never the address as prose)
    if (await page.locator('.stage-item[data-kind="web"]:not(.kept)').count() === 0) { await page.locator('.top-rail [data-layout-btn]').click(); await page.locator('.top-rail .bs-tab', { hasText: 'Fixture' }).locator('[role="tab"]').first().click(); await dismissAddress(page) } // below 1000px the chat replaced the page: return to the Browser page (the page's chip is its address field now: that click opens the Open box, so close it)
    await page.locator('.wtb .wtb-agent').click(); await page.getByRole('menuitem', { name: /^Hand this tab to / }).click()
    const sheet = page.getByRole('dialog', { name: /^Hand this page to / })
    await expect(sheet).toContainText('uses its own browser')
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
    { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
    await gotoUrl(page, base + '/')
    await expect(page.locator('.bs-tab', { hasText: 'Form' }).first()).toBeVisible()
    const box = (await page.locator('.web-view').boundingBox())!
    await page.mouse.click(box.x + 40, box.y + 40) // lands on the page's field, not an overlay
    await page.keyboard.type('alice')
    await page.keyboard.press('Enter') // goes to the page, which submits its form
    await expect.poll(() => seen.some((u) => u.startsWith('/done?u=alice'))).toBe(true)
    // Playwright's keyboard goes to the host document, not the focused page. Main forwards the browser-chrome keys the page swallowed as 'web:key' (main/web.ts, forwardsToApp is unit-tested): send that message
    await env.app.evaluate(({ webContents }) => { const host = webContents.getAllWebContents().find((w) => w.getType() === 'window' && /index\.html|localhost|file:/.test(w.getURL()) && !w.getURL().includes('quick'))!; host.send('web:key', { key: 'l', code: 'KeyL', shift: false, meta: process.platform === 'darwin', control: process.platform !== 'darwin' }) }) // an app shortcut still reaches the toolbar
    await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox')).toBeFocused() // ⌘L: the address pill
    await gotoUrl(page, base + '/done2') // after titles arrived: used to be queued forever
    await expect.poll(() => seen.includes('/done2')).toBe(true)
  } finally { srv.close() }
})
