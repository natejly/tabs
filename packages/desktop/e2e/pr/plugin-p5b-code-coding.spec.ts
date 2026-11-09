import { expect, test } from '../fixtures'

// The page fixture fails the test on any renderer console/page error, so loading the moved coding modules is the "no page errors" check.
test('a Bot opens with the coding UI modules moved into plugins/coding', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const tab = page.getByRole('tab', { name: 'Coding' })
  // The tab only exists once the Bot has coding sessions; with none, the chat rendering without errors is the check.
  if (await tab.count()) {
    await tab.click()
    await expect(page.getByText('No coding sessions').or(page.locator('.item-title').first())).toBeVisible()
  } else {
    await expect(page.getByTestId('chat-identity')).toBeVisible() // a Bot's own chat has no .chat-head bar, only split tiles do
  }
})
