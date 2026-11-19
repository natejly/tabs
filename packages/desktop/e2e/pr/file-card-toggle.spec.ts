import { expect, test } from '../fixtures'

test('fullscreen file card: view switch instead of Edit, History, no collapse or Fullscreen button', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  // No Edit button: markdown has the Live preview / Side by side view switch
  await expect(fullview.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  await expect(fullview.getByRole('button', { name: 'Live preview', exact: true })).toBeVisible()
  await expect(fullview.getByRole('button', { name: 'Side by side', exact: true })).toBeVisible()
  // History button still there
  await expect(fullview.getByRole('button', { name: 'History', exact: true })).toBeVisible()
  // Already fullscreen: no Fullscreen button, and the title does not collapse the body (collapse is for side-panel cards)
  await expect(fullview.getByRole('button', { name: 'Fullscreen', exact: true })).toHaveCount(0)
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  await page.locator('.viewer-title').click()
  await expect(body).toBeVisible()
})
