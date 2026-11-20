import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Settings > Notifications shows the calendar overlap toggle under Proactive check-ins and a click PUTs it off', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Notifications') // Proactive check-ins live on Notifications
  const sw = page.getByRole('switch', { name: 'Flag overlapping calendar events' })
  await expect(sw).toBeChecked()
  const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/settings'))
  await sw.click()
  expect((await put).postDataJSON().plugins.proactive.calendarOverlap).toBe(false)
  await expect(sw).not.toBeChecked()
  await sw.click() // leave the shared server as found
  await expect(sw).toBeChecked()
  await page.getByRole('switch', { name: 'Proactive check-ins' }).click()
  await expect(sw).toHaveCount(0)
  await page.getByRole('switch', { name: 'Proactive check-ins' }).click()
})
