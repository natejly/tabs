import { toggleFull } from '../stage'
import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'

// A file opens in a Stage tab; the top bar's full screen makes it fill the window. The header has no back arrow, no Close and no Expand (the tab and the top bar own those).
const full = async (page: import('@playwright/test').Page) => {
  const pane = await openLibraryFile(page, 'Bot 01', 'notes.md')
  await toggleFull(page)
  // A narrow window already gives the Stage the whole window: Full is not a state there (no data-full).
  await expect(page.locator('.chat-stage[data-full]')).toHaveCount(await page.locator('.chat-stage[data-narrow]').count() ? 0 : 1)
  return pane
}

test('fullscreen: no back arrow, Close or Expand in the header; Esc leaves full screen', async ({ page }) => {
  const pane = await full(page)
  const head = pane.locator('.viewer-head')
  await expect(head.getByRole('button', { name: /^(Back|Close|Expand|Restore)$/ })).toHaveCount(0)
  await expect(head.getByRole('button', { name: 'More', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-stage[data-full]')).toHaveCount(0)
  await expect(pane.locator('.viewer-head')).toBeVisible() // the viewer stays in its tab
})

test('fullscreen: the tab × closes the viewer', async ({ page }) => {
  const pane = await full(page)
  await page.locator('.top-rail .bs-tab.on .bs-x').click()
  await expect(pane).toHaveCount(0)
})
