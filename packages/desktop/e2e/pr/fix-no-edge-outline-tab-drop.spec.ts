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

// A hovered resting tab has the active tab's contour: square foot and both flares painted in the hover fill.
test('hovered tab flares are lit', async ({ page }) => {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ControlOrMeta+t')
    const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter')
  }
  const tabs = page.locator('.top-rail .bs-list > .bs-tab')
  await expect(tabs).toHaveCount(3)
  const rest = tabs.nth(1) // not first (that one has no left flare); the active tab is the last
  await rest.hover()
  const g = (pseudo: string) => rest.evaluate((el, p) => getComputedStyle(el, p).backgroundImage, pseudo)
  expect(await g('::before')).toContain('radial-gradient')
  expect(await g('::after')).toContain('radial-gradient')
  expect(await rest.evaluate((el) => getComputedStyle(el).borderBottomLeftRadius)).toBe('0px')
  const b = (await rest.boundingBox())!
  await page.screenshot({ path: test.info().outputPath('hover.png'), clip: { x: Math.max(0, b.x - 30), y: Math.max(0, b.y - 4), width: b.width + 200, height: 52 } })
})
