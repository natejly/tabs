import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Lucide sliders-horizontal, drawn in the app's 16px stroke set. */
const SETTINGS = 'M2.5 4h3.7M9.8 4h3.7M8 2.5v3M2.5 8h5.7M11.8 8h1.7M10 6.5v3M2.5 12h1.2M7.3 12h6.2M5.5 10.5v3'

test('the rail Settings button is a gear; the General tab keeps sliders', async ({ page }) => {
  const gear = page.getByRole('button', { name: 'Settings', exact: true })
  // The rail draws the gear two-tone (DuoIcon, #1242): one filled path with a hole, no sliders rects or knob circles.
  await expect(gear.locator('svg path')).toHaveCount(1)
  await expect(gear.locator('svg path')).toHaveAttribute('fill-rule', 'evenodd')
  await expect(gear.locator('rect')).toHaveCount(0)
  await expect(gear.locator('circle')).toHaveCount(0)
  await gear.click()
  await expect(page.getByRole('tab', { name: 'General' }).locator('path')).toHaveAttribute('d', SETTINGS)
  await openSettingsPage(page, 'Advanced') // the Dev mode switch is on Advanced
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
})
