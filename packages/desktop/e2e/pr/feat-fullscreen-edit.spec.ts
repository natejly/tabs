import { expect, test } from '../fixtures'

test('fullscreen: Edit button opens editor for markdown file, Done returns to preview', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md' }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()

  // Rendered preview visible, not the editor
  await expect(page.locator('.cm-editor')).toHaveCount(0)
  await expect(page.locator('.viewer-body')).toBeVisible()

  // Edit button present in fullscreen
  const editBtn = fullview.getByRole('button', { name: 'Edit', exact: true })
  await expect(editBtn).toBeVisible()

  // Click Edit → CodeMirror editor appears, Done button appears
  await editBtn.click()
  await expect(page.locator('.cm-editor')).toBeVisible()
  await expect(fullview.getByRole('button', { name: 'Done', exact: true })).toBeVisible()

  // Done → back to rendered preview
  await fullview.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.cm-editor')).toHaveCount(0)
  await expect(page.locator('.viewer-body')).toBeVisible()
})

test('fullscreen: X closes fullview and stays on library', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md' }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()

  // X closes fullview
  await fullview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(fullview).toHaveCount(0)
  // Files tree still visible (library)
  await expect(tree).toBeVisible()
})
