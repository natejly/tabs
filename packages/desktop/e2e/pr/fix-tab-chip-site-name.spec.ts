import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

// The tab shows the site's name, not the address; the × has its own slot; the strip has a steady gap. A fixture page on a *.localhost name (loopback): no real sites.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/tab-chip-site-name'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, port = 0
test.beforeAll(async () => {
  srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture video</title><body style="margin:0;background:#fff"><h1>watch</h1>') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as { port: number }).port
})
test.afterAll(() => { srv.close() })

test('the active tab is favicon and site name (no path, no reload); the × has its own slot; 6px and 8px gaps; the full URL is in the field when focused', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')
  const url = `http://youtube.localhost:${port}/watch?v=62Rfe1w9NBc`

  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  const f = body.getByRole('combobox'); await f.fill(url); await f.press('Enter')
  const field = rail.locator('.bs-tab.field')
  await expect(field).toBeVisible()
  await expect(field.getByRole('button', { name: /^Address: / })).toHaveText('YouTube') // the site name only
  await expect(field).not.toContainText('watch')
  await expect(field).not.toContainText('62Rfe1w9NBc')
  await expect(field.getByRole('button', { name: /Reload|Stop/ })).toHaveCount(0)
  await page.mouse.move(400, 500)
  await page.waitForTimeout(400)
  await shot('youtube-rest')

  // clicking the field opens the Open box with the full address to edit; Escape returns to the site name
  await field.getByRole('button', { name: /^Address: / }).click()
  const box = page.getByRole('dialog', { name: 'Open' })
  await expect(box.getByRole('combobox')).toHaveValue(url)
  await shot('youtube-focused')
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect(field.getByRole('button', { name: /^Address: / })).toHaveText('YouTube')
  // reload is in the ⋯ menu
  await rail.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: /^Reload/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // a New tab chip next to it: hover shows the ×, in its own slot at the end; the label never runs under it; gaps are 6px and 8px
  await page.keyboard.press(`${MOD}+t`)
  const chip = rail.locator('.bs-tab[data-kind="newtab"]')
  await expect(chip).toBeVisible()
  await page.mouse.move(400, 500)
  await expect(chip.locator('.bs-x')).toHaveCSS('opacity', '0')
  await chip.hover()
  await expect(chip.locator('.bs-x')).toHaveCSS('opacity', '1')
  const lab = (await chip.locator('.bs-title').boundingBox())!, x = (await chip.locator('.bs-x').boundingBox())!, cb = (await chip.boundingBox())!
  expect(lab.x + lab.width).toBeLessThanOrEqual(x.x + 0.5) // the label ends before the ×
  expect(x.width).toBe(20)
  expect(cb.x + cb.width - (x.x + x.width)).toBeGreaterThanOrEqual(3) // the × is inside the chip's right padding
  const tabs = await rail.locator('.bs-tab').all()
  const [t0, t1] = [(await tabs[0]!.boundingBox())!, (await tabs[1]!.boundingBox())!]
  expect(Math.round(t1.x - (t0.x + t0.width))).toBe(6) // between chips
  const last = (await tabs.at(-1)!.boundingBox())!, plus = (await rail.locator('.stage-open').boundingBox())!
  expect(Math.round(plus.x - (last.x + last.width))).toBe(8) // between the last chip and Open
  await shot('newtab-chip-hover')
})
