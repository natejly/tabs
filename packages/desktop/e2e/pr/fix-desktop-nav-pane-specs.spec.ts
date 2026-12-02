import { expect, setMainSize, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// A10 and A11: the narrow-window Bot panel keeps every tab inside it, and openSettingsPage works through the narrow select (700 px).


test('openSettingsPage goes through the "Settings page" select at 700 px without a label collision', async ({ page, env }) => {
  await page.locator('.rail-bot').first().waitFor()
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await setMainSize(env.app, page, 700, 600)
  try {
    await openSettingsPage(page, 'privacy')
    await expect(page.getByLabel('Settings page', { exact: true })).toHaveValue('safety')
  } finally { await setMainSize(env.app, page, win.w, win.h) } // the window is shared with later specs
})
