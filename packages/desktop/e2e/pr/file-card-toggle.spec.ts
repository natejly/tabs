import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { openViewerMenu } from '../viewerMenu'

test('fullscreen file: one header with a View | Edit toggle, a Share menu, version chip, no collapse', async ({ page }) => {
  const pane = await openLibraryFileFull(page, 'Bot 01', 'notes.md') // top-bar full screen (narrow windows are full already): a tab's viewer has no Expand
  const fullview = pane
  // View | Edit is a segmented toggle, not a menu or a button
  await expect(fullview.getByRole('radio', { name: 'View' })).toBeChecked()
  await expect(fullview.getByRole('radio', { name: 'Edit' })).not.toBeChecked()
  await expect(fullview.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  // Side by side and the file actions share the one Share menu; history is the version chip
  await openViewerMenu(fullview)
  await expect(page.getByRole('menuitemcheckbox', { name: 'Side by side', exact: true })).toBeVisible() // a checkable item
  for (const m of ['Rename', 'Move to…']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toBeVisible()
  for (const m of ['Live preview', 'History']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // A tab's header has no Expand or Restore, and no title (the tab has it)
  await expect(fullview.getByRole('button', { name: /^(Expand|Restore)$/ })).toHaveCount(0)
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  await expect(fullview.getByRole('textbox', { name: 'File name' })).toHaveCount(0)
  await expect(body).toBeVisible()
})
