import { expect, setMainSize, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// A10 and A11: the narrow-window Bot panel keeps every tab inside it, and openSettingsPage works through the narrow select (700 px).

test('Bot panel at 900 px: no handle, every tab sits inside the strip', async ({ page }) => {
  test.skip((await page.evaluate(() => innerWidth)) > 1000, 'narrow window only')
  await page.locator('.rail-bot').first().click()
  await page.keyboard.press('ControlOrMeta+i')
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await expect(pane).toBeVisible()
  await expect(pane.getByRole('separator', { name: 'Resize Bot panel' })).toBeHidden()
  // Poll: the pane settles into place just after it opens.
  await expect.poll(async () => {
    const strip = (await page.locator('.pane-tabs').boundingBox())!
    const bad: string[] = []
    for (const name of ['Details', 'Library', 'Computer', 'Context']) {
      const b = (await pane.getByRole('tab', { name, exact: true }).boundingBox())!
      if (b.x < strip.x - 1 || b.x + b.width > strip.x + strip.width - 32 + 1) bad.push(name)
    }
    return bad
  }).toEqual([])
})

test('openSettingsPage goes through the "Settings page" select at 700 px without a label collision', async ({ page, env }) => {
  await page.locator('.rail-bot').first().waitFor()
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await setMainSize(env.app, page, 700, 600)
  try {
    await openSettingsPage(page, 'privacy')
    await expect(page.getByLabel('Settings page', { exact: true })).toHaveValue('privacy')
  } finally { await setMainSize(env.app, page, win.w, win.h) } // the window is shared with later specs
})

test('A6: the health findings show on General in plain mode, hidden when empty', async ({ page, boot }) => {
  const now = Date.now()
  let recent: unknown[] = []
  await stubApi(page, /^\/api\/health\/summary/, () => ({ json: {
    now, startedAt: now - 1000, uptimeMs: 1000, windowHours: 24, bySurface: {}, byLevel: {}, crashes: 0, failedWakes: 0, failedSends: 0, failedPushes: 0, reconnects: 0, stuckJobs: [], recent,
  } }))
  await boot()
  await openSettingsPage(page, 'general')
  await expect(page.locator('.settings-page [data-setting="health.checklist"]')).toBeVisible()
  await expect(page.locator('[data-setting="health.attention"]')).toHaveCount(0)
  recent = [{ ts: new Date(now).toISOString(), source: 'scheduler', scope: 'routine:nightly', level: 'loud', surface: 'routines', msg: 'nightly keeps failing: disk full' }]
  await boot()
  await openSettingsPage(page, 'general')
  const block = page.locator('[data-setting="health.attention"]')
  await expect(block).toBeVisible()
  await expect(block).toContainText('nightly keeps failing: disk full')
})
