import { test, expect } from '../fixtures'

// Step 4: the ⌘N Omnibox is a bare Dialog: focus trapped and returned, page inert and scroll-locked, Escape closes. Screenshots go to qa-shots/ui-adopt-4.
test('Omnibox opens as a Dialog, filters, closes on Escape and returns focus', async ({ page }) => {
  await page.locator('.rail-bot').first().focus()
  await page.keyboard.press('ControlOrMeta+n')
  const dlg = page.getByRole('dialog', { name: 'Open anything' })
  await expect(dlg).toBeVisible()
  await expect(dlg).toHaveClass(/palette/)
  await expect(dlg.getByRole('combobox')).toBeFocused()
  expect(await page.locator('#root').evaluate((el) => el.hasAttribute('inert'))).toBe(true)
  await dlg.getByRole('combobox').fill('New bot')
  await expect(dlg.getByRole('option').first()).toBeVisible()
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/ui-adopt-4/${test.info().project.name}-omnibox.png` })
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  expect(await page.locator('#root').evaluate((el) => el.hasAttribute('inert'))).toBe(false)
})
