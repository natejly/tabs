import { test, expect } from '../fixtures'


test('sidebar search tooltip says Search, not More', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.locator('[data-shortcut="new"]').hover() // the search tile is the ⌘N box's entry now (#812 dropped the switcher)
  await expect(page.getByRole('tooltip')).toContainText(/^Search · /)
})

test('context menu opened then page navigated away does not crash', async ({ page }) => {
  await page.locator('.rail').waitFor()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.rail').click({ button: 'right', position: { x: 20, y: 200 } })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.waitForTimeout(300)
  expect(errors).toEqual([])
})
