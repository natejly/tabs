import { expect, test } from '../fixtures'

test('file card: no Edit button, title toggles collapse, Fullscreen replaces Open in chat', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md' }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  // Edit button appears in fullscreen for editable files (fullscreen-edit PR)
  await expect(fullview.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  // History button still there
  await expect(fullview.getByRole('button', { name: 'History', exact: true })).toBeVisible()
  // Fullscreen button (formerly Open in chat)
  await expect(fullview.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible()
  // Title toggle: body starts expanded
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  // Click title to collapse
  await page.locator('.viewer-title').click()
  await expect(body).toBeHidden()
  // Click title again to expand
  await page.locator('.viewer-title').click()
  await expect(body).toBeVisible()
})
