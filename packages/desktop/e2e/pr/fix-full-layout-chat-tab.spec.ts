import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'

// Full layout: an edge tab on the chat's side brings the chat back (also in macOS native full screen, where the pill is hidden).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/full-chat-tab'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))

test('Full shows the edge tab; click returns to Split with the chat', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const tab = page.getByTestId('chat-edge-tab')
  await expect(tab).toHaveCount(0)
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await expect(tab).toBeVisible()
  await expect(tab).toHaveAttribute('aria-label', /Show chat/)
  const box = (await tab.boundingBox())!, vw = await page.evaluate(() => innerWidth)
  expect(box.x + box.width).toBeGreaterThan(vw - 24)
  await page.evaluate(() => document.documentElement.classList.add('native-fs'))
  await expect(tab).toBeVisible()
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${SHOTS}/full-${test.info().project.name}.png` })
  const narrow = await page.evaluate(() => innerWidth < 960) // narrow has no Split: the tab goes to Chat only
  await tab.click()
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', narrow ? 'hidden' : 'split')
  await expect(page.locator('.cs-chat')).toBeVisible()
  await expect(tab).toHaveCount(0)
})
