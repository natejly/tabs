import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// The page fixture fails the test on any renderer console/page error, so loading the coding UI modules is the "no page errors" check.
test('a Bot opens with the coding UI modules in plugins/coding and no Coding tab', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await expect(page.getByTestId('chat-identity')).toBeVisible() // a Bot's own chat has no .chat-head bar, only split tiles do
  await openStagePanel(page, 'Details')
  await expect(page.getByRole('tab', { name: 'Coding' })).toHaveCount(0)
})
