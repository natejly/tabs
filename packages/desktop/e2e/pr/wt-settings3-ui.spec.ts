import { shotPath } from '../shot'
import { join } from 'node:path'
import { expect, test } from '../fixtures'

const out = shotPath('settings3-qa', 'after')

test('wide sidebar: the Files and Settings rows are inset like the other rows', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '260'))
  await page.reload()
  await page.locator('.rail.wide').waitFor() // the Inbox row is gone; the footer nav rows must keep the same inset
  const rail = await page.locator('.rail').boundingBox()
  const row = await page.locator('.rail-rows .rail-row').first().boundingBox()
  for (const name of ['Library', 'Settings']) {
    const nav = await page.locator('.rail').getByRole('button', { name, exact: true }).boundingBox()
    expect(nav!.x - rail!.x).toBeCloseTo(row!.x - rail!.x, 0)
    expect(rail!.x + rail!.width - (nav!.x + nav!.width)).toBeGreaterThanOrEqual(6)
  }
  await page.locator('.rail').screenshot({ path: join(out, `${test.info().project.name}-sidebar-wide.png`) })
})

