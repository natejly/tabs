import { test, expect } from './fixtures'

// Regression: ISSUE-005 — the dev `#calendar` gallery rendered the provider-bound ApprovalCard and crashed to a blank page
// ("useApp outside provider"); it is the screenshot hook for the calendar grid and its approval card. Found by /qa on 2026-10-21
test('#calendar gallery renders the day grid, week grid and the calendar approval card', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#calendar' })
  await page.reload()
  await expect(page.locator('#cal-day')).toBeVisible()
  await expect(page.locator('#cal-week')).toBeVisible()
  await expect(page.locator('#cal-approval').getByRole('button', { name: /Approve/ })).toBeVisible()
  await page.evaluate(() => { location.hash = '' }) // the next test shares this window
  await page.reload()
})
