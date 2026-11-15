import { expect, test } from '../fixtures'

// Attached documents render as compact cards (160-220px) that sit side by side, open on click, and keep a keyboard-reachable open button.
test('attachment cards are compact, side by side, and open the document', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 01"]') // a Main chat (#828) is already open: wait for Bot 01's own composer
  await expect(box).toBeVisible()
  await page.locator('.composer input[type="file"]').setInputFiles([
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\nhello') },
    { name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
  ])
  await box.fill('two docs')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled() // Enter while a chip uploads only toasts (friction u6)
  await box.press('Enter')
  const cards = page.locator('.transcript .doc-card')
  await expect(cards).toHaveCount(2, { timeout: 20_000 })
  const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()]
  expect(a!.width).toBeGreaterThanOrEqual(160)
  expect(a!.width).toBeLessThanOrEqual(220)
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2) // same row
  await expect(cards.first().getByRole('button', { name: /^Open / })).toBeVisible()
  await cards.first().getByRole('button', { name: /^Open / }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'notes.md' })).toHaveAttribute('aria-selected', 'true') // the document opens as a workbench tab (the Bot panel is gone)
})
