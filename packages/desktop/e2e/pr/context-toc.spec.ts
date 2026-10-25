import { expect, test } from '../fixtures'

async function openContext(page: import('@playwright/test').Page) {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01' }).click()
  const pane = page.locator('.right-pane')
  if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
  await pane.getByRole('tab', { name: 'Context' }).click()
  return pane
}

test('context tab: shows stacked bar and TOC table, not blank', async ({ page }) => {
  const pane = await openContext(page)
  await expect(pane.locator('.cm-bar')).toBeVisible({ timeout: 10_000 })
  await expect(pane.locator('.ctx-toc tr').first()).toBeVisible()
})

test('context tab: TOC row click switches active tab', async ({ page }) => {
  const pane = await openContext(page)
  const rows = pane.locator('.ctx-toc tr')
  await expect(rows.first()).toBeVisible({ timeout: 10_000 })
  const row = rows.nth(1)
  await row.click()
  await expect(row).toHaveClass(/active/)
  await expect(rows.first()).not.toHaveClass(/active/)
})
