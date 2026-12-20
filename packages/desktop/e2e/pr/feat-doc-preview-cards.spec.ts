import { expect, test, SHOWN_CHAT } from '../fixtures'

// Attached documents render as compact cards (160-220px) that sit side by side, open on click, and keep a keyboard-reachable open button.
test('attachment cards are compact, side by side, and open the document', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea[placeholder^="Message Bot 01"]') // a Main chat (#828) is already open: wait for Bot 01's own composer
  await expect(box).toBeVisible()
  await page.locator(`${SHOWN_CHAT} .composer input[type="file"]`).setInputFiles([
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\nhello') },
    { name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
  ])
  await box.fill('two docs')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled() // Enter while a chip uploads only toasts (friction u6)
  await box.press('Enter')
  const cards = page.locator(`${SHOWN_CHAT} .transcript .doc-card`)
  await expect(cards).toHaveCount(2, { timeout: 20_000 })
  const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()]
  expect(a!.width).toBeGreaterThanOrEqual(160)
  expect(a!.width).toBeLessThanOrEqual(220)
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2) // same row
  await expect(cards.first().getByRole('button', { name: /^Open / })).toBeVisible()
  await cards.first().getByRole('button', { name: /^Open / }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.top-rail .bs-tab.on [role="tab"]')).toHaveAttribute('aria-label', /^notes\.md/) // the document opens on the Stage
})
