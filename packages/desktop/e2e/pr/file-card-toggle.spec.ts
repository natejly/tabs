import { expect, test } from '../fixtures'
import { openViewerMenu } from '../viewerMenu'

test('fullscreen file: one header with a View | Edit toggle, a Share menu, version chip, no collapse', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  // View | Edit is a segmented toggle, not a menu or a button
  await expect(fullview.getByRole('radio', { name: 'View' })).toBeChecked()
  await expect(fullview.getByRole('radio', { name: 'Edit' })).not.toBeChecked()
  await expect(fullview.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  // Side by side and the file actions share the one Share menu; history is the version chip
  await openViewerMenu(fullview)
  for (const m of ['Side by side', 'Rename', 'Move to…']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toBeVisible()
  for (const m of ['Live preview', 'History']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // The overlay is already expanded: no Expand button, and the title is a rename field, not a collapse toggle
  await expect(fullview.getByRole('button', { name: 'Expand', exact: true })).toHaveCount(0)
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  await fullview.getByRole('textbox', { name: 'File name' }).click()
  await expect(body).toBeVisible()
})
