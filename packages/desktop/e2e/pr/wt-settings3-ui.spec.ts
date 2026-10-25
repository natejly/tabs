import { join } from 'node:path'
import { expect, test } from '../fixtures'

const out = join(import.meta.dirname, '..', 'artifacts', 'settings3-qa', 'after')

test('wide sidebar: Inbox row is inset like the other rows', async ({ page, env }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '260'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const rail = await page.locator('.rail').boundingBox()
  const inbox = await page.locator('.rail-inbox').boundingBox()
  const row = await page.locator('.rail-rows .rail-row').first().boundingBox()
  expect(inbox!.x - rail!.x).toBeCloseTo(row!.x - rail!.x, 0)
  expect(rail!.x + rail!.width - (inbox!.x + inbox!.width)).toBeGreaterThanOrEqual(6)
  await page.locator('.rail').screenshot({ path: join(out, `${test.info().project.name}-sidebar-wide.png`) })
})

test('Cmd-I panel: the close button stays at the top right while the panel scrolls', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+i' : 'Control+i')
  const pane = page.locator('.right-pane')
  await expect(pane).toBeVisible()
  const close = pane.getByRole('button', { name: 'Hide details' })
  const before = await close.boundingBox()
  await pane.locator('.right-pane-in').evaluate((e) => { e.scrollTop = e.scrollHeight })
  const after = await close.boundingBox()
  const box = await pane.boundingBox()
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2)
  expect(box!.x + box!.width - (after!.x + after!.width)).toBeLessThan(32)
  await pane.screenshot({ path: join(out, `${test.info().project.name}-cmdi-panel.png`) })
  await close.click()
  await expect(pane).toHaveCount(0)
})
