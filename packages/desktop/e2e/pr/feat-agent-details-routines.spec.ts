import { test, expect } from '../fixtures'

test('Routines and New routine appear in palette without query', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const list = page.locator('.palette-list')
  await expect(list).toBeVisible()
  await expect(list.getByText('Routines')).toBeVisible()
  await expect(list.getByText('New routine')).toBeVisible()
  await expect(list.getByText('New bot')).toBeVisible()
  await expect(list.getByText('New crew')).toBeVisible()
})

test('Actions section is present in the palette', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.locator('.palette-label', { hasText: 'Actions' })).toBeVisible()
})
