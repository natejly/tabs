import { expect, test } from '../fixtures'

// A Bot whose turn only waits on a coding session or worker reads as watching: its eyes scan, the status line is calm (no shimmer). The line for work still running after a turn ends is calm too.
test('watching and children-running status lines do not shimmer; the watching Bot wears the watching mood', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  await expect(page.locator('#chat-states')).toBeVisible()
  const w = page.locator('section[data-state="status-watching"]')
  await w.scrollIntoViewIfNeeded()
  const line = w.locator('.activity-line')
  await expect(line).toContainText('Watching Fix login')
  await expect(line).toHaveClass(/status-calm/)
  await expect(line).not.toHaveClass(/shimmer/)
  expect(await line.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
  await expect(w.getByRole('img', { name: /watching/ })).toHaveCount(1)
  const c = page.locator('section[data-state="status-children"]')
  const link = c.getByRole('button', { name: /Fix login\. Open tasks/ })
  await expect(link).toBeVisible()
  await expect(link).not.toHaveClass(/shimmer/)
  expect(await link.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
  // the working state keeps its shimmer
  await expect(page.locator('section[data-state="status-working"] .activity-line')).toHaveClass(/shimmer/)
})
