import { expect, test } from '../fixtures'

// The page fixture fails the test on any renderer console/page error, so reaching the view is the "no page errors" check.
test('Apps > Claude Code still renders its app view after the plugin move', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Apps', exact: true }).click()
  await page.getByRole('button', { name: /Claude Code/ }).first().click()
  await expect(page.getByText(/Your Bot starts Claude Code sessions from chat\./)).toBeVisible()
})
