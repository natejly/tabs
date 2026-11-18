import http from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

// Open in Chrome on an owner tab: the opener is stubbed (BOATHOUSE_OPEN_IN_CHROME_STUB logs the target), so no real Chrome is touched.
const LOG = join(mkdtempSync(join(tmpdir(), 'bh-oic-')), 'opened.log')
writeFileSync(LOG, '')
process.env.BOATHOUSE_OPEN_IN_CHROME_STUB = LOG
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-open-in-chrome'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const EXT = 'ddhfbohjlpendkdhjjbhkbddcnmmfgik'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><body style="font:20px sans-serif"><h1>Fixture page</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('Open in Chrome opens the page, and with the extension paired its handoff page for this Bot', async ({ page, env }) => {
  test.setTimeout(90_000)
  test.skip(process.platform !== 'darwin', 'the Chrome launcher is macOS only')
  mkdirSync(SHOTS, { recursive: true })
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
  expect(lines()[0]).toBe(`chrome ${base}/one`) // not paired: the page itself

  const r = await fetch(`${env.url}/api/chromectl/pair`, { method: 'POST', headers: { origin: `chrome-extension://${EXT}` } })
  expect(r.ok).toBe(true)
  await open()
  await expect.poll(lines).toHaveLength(2)
  const u = new URL(lines()[1].replace(/^chrome /, ''))
  expect(u.protocol).toBe('chrome-extension:'); expect(u.host).toBe(EXT); expect(u.pathname).toBe('/handoff.html')
  expect(u.searchParams.get('url')).toBe(`${base}/one`)
  expect(u.searchParams.get('bot')).toMatch(/^[\w-]+$/)
  await expect(page.getByText(/Click the button there/)).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/open-in-chrome-dark.png` })
})
