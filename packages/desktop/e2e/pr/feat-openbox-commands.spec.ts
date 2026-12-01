import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

// The New tab's `>` commands. A local fixture page only; nothing is sent.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-openbox-commands'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture page</title><body style="font:20px sans-serif"><h1>Fixture</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('New tab: > lists commands (Stop all Bots among them) and runs one', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  const f = body.getByRole('combobox')
  await f.fill(base); await f.press('Enter') // opens the fixture page
  await expect(page.getByTestId('omnibox').last()).toContainText('127.0.0.1')

  await page.keyboard.press(`${MOD}+t`)
  await expect(body.getByRole('option', { name: /^Summarize this page/ })).toHaveCount(0)

  await page.keyboard.press(`${MOD}+t`)
  await f.fill('>')
  await expect(body.getByRole('option', { name: /Stop all Bots/ })).toBeVisible({ timeout: 10_000 })
  await expect(body.getByRole('option', { name: /New bot/ })).toBeVisible()
  await expect(body.getByRole('option', { name: /Chat only \(hide the tabs\) and back/ })).toBeVisible()
  await f.fill('> full')
  await expect(body.getByRole('option', { name: /Layout: Full/ })).toBeVisible()
  await page.mouse.move(400, 520)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-commands-${theme}.png` })
  await f.press('Enter')
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full') // the command ran
  await expect(f).toHaveValue('')
})
