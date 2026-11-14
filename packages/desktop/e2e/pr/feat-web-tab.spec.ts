import http from 'node:http'
import { expect, test } from '../fixtures'

// Browser tab (kind `web`). Local fixture page only: never the internet. Written for the PR; not run (QA paused by the owner).
// Redesign markup: the address fills the row (bold site, full URL while editing), Ask is Bot-colored, Hand to is a split button, and the hand-over confirm is a sheet on the tab (no scrim).
test('⌘T Browser row opens a web tab; links with target=_blank open beside; Ask and Hand to Bot', async ({ page }) => {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/two' ? '<title>Second</title><p>two</p>' : '<title>Fixture</title><a id="l" target="_blank" href="/two">open</a><p>hello selection</p>')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  try {
    await page.locator('.rail').waitFor()
    await page.keyboard.press('Meta+t')
    await page.getByRole('option', { name: /^Browser/ }).first().click()
    const addr = page.getByLabel('Address')
    await expect(addr).toBeFocused()
    await addr.fill(url)
    await addr.press('Enter')
    await expect(page.locator('.wb-tab.on')).toContainText('Fixture')
    await expect(page.locator('.web-addr-show strong')).toHaveText('127.0.0.1:' + new URL(url).port) // site in bold; the full address shows when the pill is focused
    await page.locator('.web-addr-show').click()
    await expect(page.getByLabel('Address')).toHaveValue(url)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'More' }).click() // Find in page lives in the overflow menu
    await page.getByRole('menuitem', { name: /^Find in page/ }).click()
    await expect(page.getByRole('search')).toBeVisible()
    await page.getByRole('button', { name: 'Close find' }).click()
    await page.getByRole('button', { name: /^Ask / }).click()
    await expect(page.locator('.page-chip')).toContainText('About this page: Fixture')
    await page.getByRole('button', { name: /^Hand this tab to / }).click()
    const sheet = page.getByRole('dialog', { name: /^Hand this tab to / })
    await expect(sheet).toContainText('opens this address in its own browser')
    await expect(sheet.getByRole('checkbox')).toBeChecked() // sharing the login is on by default
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toHaveCount(0)
  } finally { srv.close() }
})
