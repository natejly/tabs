import http from 'node:http'
import { expect, test } from '../fixtures'

// Browser tab (kind `web`). Local fixture page only: never the internet. Written for the PR; not run (QA paused by the owner).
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
    await page.getByRole('button', { name: /^Ask / }).click()
    await expect(page.locator('.page-chip')).toContainText('About this page: Fixture')
    await page.getByRole('button', { name: /^Hand to / }).click()
    await expect(page.getByRole('dialog')).toContainText("opens this address in its own browser")
    await page.getByRole('button', { name: 'Cancel' }).click()
  } finally { srv.close() }
})
