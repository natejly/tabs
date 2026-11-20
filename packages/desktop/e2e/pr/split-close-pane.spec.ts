import type { Page } from '@playwright/test'
import { boxOf, expect, test } from '../fixtures'

/** Tile minimize/close live in the tile's chat head, so the right panel's own X (hide details) never sits under them. Drag is synthetic: see tiles.spec.ts. */
const rail = (page: Page, name: string) => page.locator(`.rail-tile[aria-label="${name}"]`)
const tile = (page: Page, name: string) => page.getByRole('group', { name: `${name} tile` })

test('closing the details pane inside a tile keeps the split; tile close removes only that tile', async ({ page }) => {
  await rail(page, 'Bot 01').click()
  const area = page.locator('.chat-area')
  await expect(area).toBeVisible()
  const b = await boxOf(area)
  const src = await rail(page, 'Bot 02').elementHandle()
  await page.evaluate(([el, x, y]) => {
    const dt = new DataTransfer()
    const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
    fire(el as Element, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter'); fire(over, 'dragover'); fire(over, 'drop'); fire(el as Element, 'dragend')
  }, [src, b.x + b.width - 12, b.y + b.height / 2] as const)
  await expect(page.locator('.tile')).toHaveCount(2)
  const t = tile(page, 'Bot 02')
  await expect(t.locator('.chat-head .tile-close')).toHaveCount(1)
  await expect(t.locator(':scope > .tile-close, :scope > .tile-min')).toHaveCount(0)
  // Open the details pane in the tile, then close it with its own X: the split must survive.
  await t.getByRole('button', { name: /side panel/i }).first().click() // was Show details
  const x = t.locator('.pane-close')
  await expect(x).toBeVisible()
  await x.click()
  await expect(page.locator('.tile')).toHaveCount(2)
  // Closing a tile leaves one chat, shown full.
  await t.getByRole('button', { name: 'Close Bot 02' }).click()
  await expect(page.locator('.tile')).toHaveCount(0)
  await expect(page.locator('.chat-area')).toBeVisible()
})
