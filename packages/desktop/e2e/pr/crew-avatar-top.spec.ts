import { expect, test } from '../fixtures'

test('crew chat: sender name above the first bubble of a run, avatar only on that first bubble', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('avatar position check')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.sender-run.first .sender-avatar > *').first()).toBeVisible() // the first sender gets its avatar again (4705e9ca; 'crew chat shows the first sender avatar')
  await expect(page.locator('.sender-run:not(.first) .sender-avatar > *')).toHaveCount(0)
  // #824's mini character in the crew status row is not asserted: the fake reply lands in ms, so that row never mounts here (the solo chat's mini is covered by feat-chat-activity).
  const runs = page.locator('.sender-run')
  const n = await runs.count()
  for (let i = 0; i < n; i++) {
    const r = runs.nth(i)
    const isFirst = (await r.getAttribute('class'))!.includes('first')
    await expect(r.locator('.sender-name')).toHaveCount(isFirst ? 1 : 0) // name above the first bubble of a run only
  }
})
