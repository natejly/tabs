import { expect, test } from '../fixtures'

const SHOT = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent/9614d9ae-87e4-4d25-924c-efaab574ef52/scratchpad/composer-after.png'

test('skip-mode label is vertically centered with the model select, which fits its text', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  await box.click()
  await box.press('Shift+Tab') // Plan
  await box.press('Shift+Tab') // Skip (asks first)
  await page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()
  const label = page.locator('.composer .mode-label')
  await expect(label).toHaveText('Skip permissions')
  const select = page.locator('.composer .composer-model select')
  const l = (await label.boundingBox())!
  const s = (await select.boundingBox())!
  console.log('MEASURE label center', l.y + l.height / 2, 'h', l.height, '| select center', s.y + s.height / 2, 'h', s.height, 'w', s.width)
  expect(Math.abs(l.y + l.height / 2 - (s.y + s.height / 2))).toBeLessThanOrEqual(2)
  expect(await select.evaluate((e: HTMLSelectElement) => e.selectedOptions[0].textContent)).toBe('Default')
  expect(s.width).toBeLessThan(120)
  await page.locator('.composer').first().screenshot({ path: SHOT })
})
