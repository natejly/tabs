import { expect, test } from '../fixtures'

/** feat/claude-logo: the Bot chat model button wears the Claude spark, not the Anthropic "A". */
test('composer model button shows the Claude logo', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const trigger = page.locator('.mp-trigger').first()
  const logo = trigger.getByTestId('provider-logo-claude')
  await expect(logo).toBeAttached()
  expect(await logo.evaluate((e) => getComputedStyle(e).color)).toBe('rgb(217, 119, 87)')
  await page.screenshot({ path: '/tmp/feat-claude-logo/composer.png' })
})
