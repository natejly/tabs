import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { openViewerMenu } from '../viewerMenu'

test('fullscreen file: one header with a Preview | Source toggle, a Share menu, version chip, no collapse', async ({ page }) => {
  const pane = await openLibraryFileFull(page, 'Bot 01', 'notes.md') // top-bar full screen (narrow windows are full already): a tab's viewer has no Expand
  const fullview = pane
  // Preview | Source is a segmented toggle, not a menu or a button
  await expect(fullview.getByRole('radio', { name: 'Preview' })).toBeChecked()
  await expect(fullview.getByRole('radio', { name: 'Source' })).not.toBeChecked()
  await expect(fullview.getByRole('button', { name: 'Source', exact: true })).toHaveCount(0)
  // The file actions share the one Share menu (no Side by side any more); history is the version chip
  await openViewerMenu(fullview)
  await expect(page.getByRole('menuitemcheckbox', { name: 'Side by side', exact: true })).toHaveCount(0)
  for (const m of ['Rename', 'Move to…']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toBeVisible()
  for (const m of ['Live preview', 'History', 'Block editing (classic)']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // A tab's header has no Expand or Restore, and no title (the tab has it)
  await expect(fullview.getByRole('button', { name: /^(Expand|Restore)$/ })).toHaveCount(0)
  const body = page.locator('.viewer-body')
  await expect(body).toBeVisible()
  await expect(fullview.getByRole('textbox', { name: 'File name' })).toHaveCount(0)
  await expect(body).toBeVisible()
})
