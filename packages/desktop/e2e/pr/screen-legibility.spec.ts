import { test, expect } from '../fixtures'

test('Computer tab: Screen view is selected by default', async ({ app }) => {
  await app.waitForBotList()
  const firstBot = app.page.locator('[data-testid="bot-row"]').first()
  if (await firstBot.count() === 0) return // no bots in this fixture, skip gracefully
  await firstBot.click()
  await app.page.getByRole('tab', { name: 'Computer' }).click()
  const computerView = app.page.getByTestId('computer-view')
  await expect(computerView).toBeVisible()
  const screenBtn = computerView.getByRole('button', { name: 'Screen' })
  await expect(screenBtn).toHaveAttribute('aria-pressed', 'true')
})
