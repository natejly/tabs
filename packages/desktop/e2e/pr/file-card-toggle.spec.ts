import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'
import { openViewerMenu } from '../viewerMenu'

test('fullscreen file: one header with a View | Edit toggle, a Share menu, version chip, no collapse', async ({ page }) => {
  const pane = await openLibraryFile(page, 'Bot 01', 'notes.md')
  await pane.getByRole('button', { name: 'Expand', exact: true }).click() // beside the chat the viewer has Expand; expanded it fills the window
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
  // The overlay is already expanded: Restore instead of Expand, and the title is a rename field, not a collapse toggle
  await expect(fullview.getByRole('button', { name: 'Expand', exact: true })).toHaveCount(0)
  await expect(fullview.getByRole('button', { name: 'Restore', exact: true })).toBeVisible()
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  await fullview.getByRole('textbox', { name: 'File name' }).click()
  await expect(body).toBeVisible()
})
