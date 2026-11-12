import { expect, test } from '../fixtures'

const SHOT = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent/9614d9ae-87e4-4d25-924c-efaab574ef52/scratchpad/composer-after.png'

test('skip-mode label is vertically centered with the model button, both in the row under the composer', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  await box.click()
  await box.press('Shift+Tab') // Plan
  await box.press('Shift+Tab') // Skip (asks first)
  await page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()
  const label = page.locator('.composer-meta .mode-label')
  await expect(label).toHaveText('Skip permissions')
  const model = page.locator('.composer-meta .mp-trigger')
  const l = (await label.boundingBox())!
  const m = (await model.boundingBox())!
  expect(Math.abs(l.y + l.height / 2 - (m.y + m.height / 2))).toBeLessThanOrEqual(2)
  expect(m.x + m.width).toBeLessThanOrEqual(l.x + 0.5) // model left of the mode label
  await page.locator('.composer-meta').screenshot({ path: SHOT })
})
