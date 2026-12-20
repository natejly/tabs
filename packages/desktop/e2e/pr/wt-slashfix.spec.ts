import { test, expect, shownChat, SHOWN_CHAT } from '../fixtures'

// The composer wrap is height:0 (it floats over the transcript); the slash popup used to flex-shrink to an empty bar.
test('slash popup: lists commands, filters, and keyboard picks', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const box = shownChat(page).box
  const pop = page.locator('.slash-list')
  await box.fill('/')
  await expect(pop).toBeVisible()
  expect(await pop.locator('[role=option]').count()).toBeGreaterThan(3)
  const first = pop.locator('[role=option]').first()
  await expect(first).toBeVisible()
  expect((await first.boundingBox())!.height, 'items have real height').toBeGreaterThan(16)
  expect((await pop.boundingBox())!.height, 'popup is not collapsed').toBeGreaterThan(60)
  await box.fill('/mee')
  await expect(pop.locator('[role=option]')).toHaveCount(1)
  await expect(pop.getByRole('option', { name: /\/meeting/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('/meeting ')
  await box.fill('/zzz')
  await expect(pop).toHaveCount(0)
  await box.fill('/')
  await page.keyboard.press('ArrowDown')
  await expect(pop.locator('[aria-selected=true]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
})
