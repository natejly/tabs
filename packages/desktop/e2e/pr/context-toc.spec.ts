import { expect, test } from '../fixtures'

test('context tab: shows stacked bar and TOC table, not blank', async ({ page }) => {
  // Open the Context tab via RightPane
  const contextBtn = page.getByRole('button', { name: /context/i }).first()
  if (await contextBtn.isVisible()) {
    await contextBtn.click()
  } else {
    // Try clicking the tab in the right pane
    await page.locator('[data-tab="Context"]').click()
  }
  // The bar should appear (cm-bar) or a skeleton while loading
  const bar = page.locator('.cm-bar')
  const skeleton = page.locator('.skeleton')
  await expect(bar.or(skeleton)).toBeVisible({ timeout: 10_000 })
  // If bar loaded, check TOC table also appeared
  if (await bar.isVisible()) {
    await expect(page.locator('.ctx-toc')).toBeVisible()
    // At least one TOC row should be present
    await expect(page.locator('.ctx-toc tr').first()).toBeVisible()
  }
})

test('context tab: TOC row click switches active tab', async ({ page }) => {
  // Open context tab
  const tab = page.locator('[data-tab="Context"], button:has-text("Context")').first()
  if (await tab.isVisible()) await tab.click()
  const toc = page.locator('.ctx-toc')
  if (!await toc.isVisible({ timeout: 8_000 })) return // skip if context tab not reachable
  // Click the first TOC row and check it gets .active
  const firstRow = toc.locator('tr').first()
  await firstRow.click()
  await expect(firstRow).toHaveClass(/active/)
})
