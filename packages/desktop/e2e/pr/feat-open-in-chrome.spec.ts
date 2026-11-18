import http from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { OPEN_LOG as LOG, resetOpenLog } from '../openInChromeStub'

// Open in Chrome on an owner tab: the opener is stubbed (BOATHOUSE_OPEN_IN_CHROME_STUB logs the target), so no real Chrome is touched.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-open-in-chrome'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><body style="font:20px sans-serif"><h1>Fixture page</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('Open in Chrome opens the page itself (never an extension page)', async ({ page }) => {
  test.setTimeout(90_000)
  test.skip(process.platform !== 'darwin', 'the Chrome launcher is macOS only')
  mkdirSync(SHOTS, { recursive: true }); resetOpenLog()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`${base}/one`); await f.press('Enter')
  const rail = page.locator('.top-rail')
  await expect(rail.getByRole('button', { name: /^Address: / })).toContainText('127.0.0.1')
  const open = async () => { await rail.getByRole('button', { name: 'More' }).click(); await page.getByRole('menuitem', { name: 'Open in Chrome' }).click() }
  const lines = () => readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean)

  await open()
  await expect.poll(lines).toHaveLength(1)
  expect(lines()[0]).toBe(`chrome ${base}/one`)
  await page.screenshot({ path: `${SHOTS}/open-in-chrome-dark.png` })
})
