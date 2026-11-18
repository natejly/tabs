import http from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// Hardening: Open in Chrome on a page with a long address (a search result or an OAuth link) opens it and says so; the opener is stubbed, no real Chrome is touched.
const LOG = join(mkdtempSync(join(tmpdir(), 'bh-harden-oic-')), 'opened.log')
writeFileSync(LOG, '')
process.env.BOATHOUSE_OPEN_IN_CHROME_STUB = LOG
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><body style="font:20px sans-serif"><h1>Fixture page</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('Open in Chrome with a 4000 character address opens the page itself and does not claim a browser it did not use', async ({ page, env }) => {
  test.setTimeout(90_000)
  test.skip(process.platform !== 'darwin', 'the Chrome launcher is macOS only')
  const long = `${base}/search?q=${'x'.repeat(4000)}`
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.keyboard.press(`${MOD}+t`)
  const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(long); await f.press('Enter')
  const rail = page.locator('.top-rail')
  await expect(rail.getByRole('button', { name: /^Address: / })).toContainText('127.0.0.1')
  await rail.getByRole('button', { name: 'More' }).click(); await page.getByRole('menuitem', { name: 'Open in Chrome' }).click()
  await expect.poll(() => readFileSync(LOG, 'utf8').trim()).toBe(`chrome ${long}`)
  await expect(page.getByText('Opened in Chrome')).toBeVisible()
})
