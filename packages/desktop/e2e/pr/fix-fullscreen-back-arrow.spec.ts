import { expect, test } from '../fixtures'

test('fullscreen: one Close (X) in the header, no back arrow; Esc closes', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  await expect(fullview.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
  await expect(fullview.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  // Esc closes the overlay, still on the files page
  await page.keyboard.press('Escape')
  await expect(fullview).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'All files' })).toBeVisible()
})

test('fullscreen: Close click closes the overlay and stays on the files page', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  await fullview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(fullview).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'All files' })).toBeVisible()
})
