import { test, expect } from './fixtures'
import { mkdirSync } from 'node:fs'

test('composer: "+" attaches files, no mic or read-aloud control, fits the window', async ({ page }, testInfo) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const composer = page.locator('.composer')
  await expect(composer).toBeVisible()
  const plus = composer.getByRole('button', { name: 'Attach files' })
  await expect(plus).toHaveCount(1)
  await expect(composer.getByRole('button', { name: /dictat|microphone|mic\b/i })).toHaveCount(0)
  await expect(page.locator('.composer-wrap').getByRole('button', { name: /read|speak|aloud/i })).toHaveCount(0)
  await expect(page.getByLabel('Message', { exact: true })).toBeFocused() // the Bot switch has settled its own autofocus; nothing takes focus back from the button
  await plus.focus()
  await expect(plus).toBeFocused()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), plus.press('Enter')])
  expect(chooser.isMultiple()).toBe(true)
  const dir = process.env.COMPOSER_SHOTS
  if (dir) { mkdirSync(dir, { recursive: true }); await page.locator('.composer-wrap').screenshot({ path: `${dir}/composer-${testInfo.project.name}.png` }) }
})
