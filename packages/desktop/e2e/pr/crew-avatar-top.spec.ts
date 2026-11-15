import { expect, test } from '../fixtures'

test('crew chat: sender name (no avatar) above the first bubble of a run', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('avatar position check')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.sender-avatar')).toHaveCount(0) // names only, no characters
  // #824 put the Bot's mini character left of the name in the crew status row, but the fake reply lands in ms so that row never mounts here (a MutationObserver saw no status row at all): the mini is asserted in feat-chat-activity (solo chat).
  const runs = page.locator('.sender-run')
  const n = await runs.count()
  for (let i = 0; i < n; i++) {
    const r = runs.nth(i)
    const isFirst = (await r.getAttribute('class'))!.includes('first')
    await expect(r.locator('.sender-name')).toHaveCount(isFirst ? 1 : 0) // name above the first bubble of a run only
  }
})
