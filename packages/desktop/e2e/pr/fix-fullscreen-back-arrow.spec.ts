import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'

// A file opens beside its Bot's chat; Expand makes it fill the window. Either way the header has one Close and no back arrow.
const expanded = async (page: import('@playwright/test').Page) => {
  const pane = await openLibraryFile(page, 'Bot 01', 'notes.md')
  await pane.getByRole('button', { name: 'Expand', exact: true }).click()
  const fullview = page.locator('.fullview')
  await fullview.waitFor()
  return { pane, fullview }
}

test('fullscreen: one Close (X) in the header, no back arrow; Esc leaves the overlay', async ({ page }) => {
  const { pane, fullview } = await expanded(page)
  await expect(fullview.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
  await expect(fullview.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  // Esc leaves the expanded overlay; the viewer stays in the Bot panel
  await page.keyboard.press('Escape')
  await expect(fullview).toBeHidden()
  await expect(pane.getByRole('textbox', { name: 'File name' })).toHaveValue('notes.md')
})

test('fullscreen: Close click closes the overlay and the viewer, leaving the Bot chat', async ({ page }) => {
  const { pane, fullview } = await expanded(page)
  await fullview.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(fullview).toBeHidden()
  await expect(pane.getByRole('textbox', { name: 'File name' })).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toBeVisible()
})
