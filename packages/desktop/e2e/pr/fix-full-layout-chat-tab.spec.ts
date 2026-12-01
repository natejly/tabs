import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'

// Full layout: an edge tab on the chat's side brings the chat back (also in macOS native full screen, where the pill is hidden).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/full-chat-tab'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))

test('Full shows a side tab low on the chat edge; a click pins the chat open (narrow: back to Chat only)', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const tab = page.getByTestId('chat-edge-tab')
  await expect(tab).toHaveCount(0)
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await expect(tab).toBeVisible()
  await expect(tab).toHaveAttribute('aria-label', /Show chat with .+ \((⌘|Ctrl\+)L\)/)
  await expect(page.getByText('Tabby', { exact: true }).locator('xpath=ancestor-or-self::button[-testid="chat-edge-tab"]')).toHaveCount(0) // avatar only: the name is in the label and tooltip
  const box = (await tab.boundingBox())!, vw = await page.evaluate(() => innerWidth), vh = await page.evaluate(() => innerHeight)
  expect(box.x + box.width).toBeGreaterThan(vw - 2) // flush on the right edge
  expect(box.height).toBeGreaterThan(box.width) // a vertical tab
  expect(box.y + box.height / 2).toBeGreaterThan(vh * 0.6) // low on the edge, not centred
  expect(await tab.evaluate((el) => +getComputedStyle(el).opacity)).toBeGreaterThanOrEqual(0.85)
  await page.evaluate(() => document.documentElement.classList.add('native-fs'))
  await expect(tab).toBeVisible()
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${SHOTS}/full-${test.info().project.name}.png` })
  const narrow = await page.evaluate(() => innerWidth < 960) // narrow has no floating window: the tab goes to Chat only
  await tab.click()
  if (narrow) {
    await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'hidden')
    await expect(page.locator('.cs-chat')).toBeVisible()
    await expect(tab).toHaveCount(0)
  } else {
    await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
    await expect(page.locator('.cs-chat.strip.drawer .cs-chat-in')).toBeVisible()
    await expect(tab).toHaveAttribute('data-open', '')
  }
})
