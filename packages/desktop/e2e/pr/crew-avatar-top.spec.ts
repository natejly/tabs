import { expect, test } from '../fixtures'

test('crew chat: sender avatar is at the top-left (first bubble of run), not bottom-left', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('avatar position check')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  const runs = page.locator('.sender-run')
  const n = await runs.count()
  for (let i = 0; i < n; i++) {
    const r = runs.nth(i)
    const cls = (await r.getAttribute('class'))!
    const isFirst = cls.includes('first')
    // avatar child present on first run entries, absent on middle/last
    await expect(r.locator('.sender-avatar > *')).toHaveCount(isFirst ? 1 : 0)
  }
  // If a run has both first and last (single-message run), avatar is visible
  const solo = runs.filter({ has: page.locator('.sender-avatar > *') }).first()
  if (await solo.count()) {
    await expect(solo).toHaveClass(/first/)
  }
})
