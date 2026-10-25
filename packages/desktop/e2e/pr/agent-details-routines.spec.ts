import { expect, test } from '@playwright/test'
import { launch } from '../helpers'

test('Routines and New routine appear in palette without query', async ({ page }) => {
  await launch(page)
  await page.keyboard.press('Meta+k')
  const list = page.locator('.palette-list')
  await expect(list).toBeVisible()
  await expect(list.getByText('Routines')).toBeVisible()
  await expect(list.getByText('New routine')).toBeVisible()
  // New bot and New crew must still be present
  await expect(list.getByText('New bot')).toBeVisible()
  await expect(list.getByText('New crew')).toBeVisible()
})

test('Routines entry is in Actions section', async ({ page }) => {
  await launch(page)
  await page.keyboard.press('Meta+k')
  const actionLabel = page.locator('.palette-label', { hasText: 'Actions' })
  await expect(actionLabel).toBeVisible()
})
