import { test, expect } from '../fixtures'

test('Routines and New routine appear in palette without query', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('>')
  const list = page.locator('.palette-list')
  await expect(list).toBeVisible()
  await expect(list.getByText('Routines', { exact: true })).toBeVisible()
  await expect(list.getByText('New routine')).toBeVisible()
  await expect(list.getByText('New bot')).toBeVisible()
  await expect(list.getByText('New crew')).toBeVisible()
})

test('Commands chip is present in the ⌘N box and `>` lists commands', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('button', { name: 'Commands', exact: true })).toBeVisible()
  await page.locator('.palette input').fill('>')
  await expect(page.getByRole('option', { name: 'New routine' })).toBeVisible()
})
