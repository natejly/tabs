import { expect, test } from '../fixtures'

// The inset .main panel has no edge outline, and a file drag over the tab strip does not light the chat composer.
test('no panel outline; strip drag leaves composer unlit', async ({ page }) => {
  await expect(page.locator('.main').first()).toBeVisible()
  expect(await page.locator('.main').first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
  const composer = page.locator('.cshell').first()
  await expect(composer).toBeVisible()
  const fire = (sel: string) => page.evaluate((s) => {
    const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt'))
    document.querySelector(s)!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, sel)
  await fire('.cshell')
  await expect(composer).toHaveClass(/dragging/)
  await page.evaluate(() => { const bs = document.createElement('div'); bs.className = 'bs'; bs.id = 'fake-bs'; document.body.append(bs) })
  await fire('#fake-bs')
  await expect(composer).not.toHaveClass(/dragging/)
})
