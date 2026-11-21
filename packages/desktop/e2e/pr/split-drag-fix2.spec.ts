import { boxOf, expect, test } from '../fixtures'

/**
 * Regression: f596ef61 narrowed ".tile .chat-head, .tile .chat-head *" to ".tile .chat-head .btn, button",
 * leaving the tile header itself as a native -webkit-app-region:drag region. On macOS/Electron the OS
 * intercepts mouse events in drag regions during an HTML5 drag, swallowing dragover events and breaking
 * the drop-into-split UX. Fix: restore .tile .chat-head to no-drag.
 */
test('tile chat-head is no-drag in split view', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const row = (n: string) => page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: new RegExp(`^${n}$`) }) })
  await row('Bot 01').click()
  const area = page.locator('.chat-area')
  await expect(area).toBeVisible()

  // Drag Bot 02 into split (same synthetic approach as split-drag-fix.spec.ts).
  const b = await boxOf(area), x = b.x + b.width - 12, y = b.y + b.height / 2
  const src = await row('Bot 02').elementHandle()
  await page.evaluate(([el, x, y]) => {
    const dt = new DataTransfer()
    const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
    fire(el as Element, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter'); fire(over, 'dragover')
    fire(over, 'drop'); fire(el as Element, 'dragend')
  }, [src, x, y] as const)
  await expect(page.locator('.tile')).toHaveCount(2)

  // Now in split view: every .tile .chat-head must be no-drag so Electron does not swallow dragover events.
  const allNoDrag = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.tile .chat-head')].every(
      (el) => (getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region')) === 'no-drag'
    )
  )
  expect(allNoDrag, '.tile .chat-head elements are no-drag').toBe(true)
})

/**
 * Crew rows must not set the split-screen MIME type on their DataTransfer — the tile system only
 * renders bots, so crew IDs are rejected by ChatArea.plan(). Previously startDrag(e, c.id) was called
 * from crewRow.onDragStart, which set 'application/x-boathouse-bot' even though no drop was possible.
 */
test('crew row drag does not set the split-screen MIME type', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  // Need at least one crew row in the sidebar. Skip if none exist.
  const crewRow = page.locator('.rail-rows .rail-row-crew').first()
  if (await crewRow.count() === 0) return

  const hasMime = await page.evaluate(async () => {
    let found = false
    const el = document.querySelector('.rail-row-crew')
    if (!el) return false
    const listener = (e: Event) => { found = (e as DragEvent).dataTransfer?.types.includes('application/x-boathouse-bot') ?? false }
    el.addEventListener('dragstart', listener, { once: true })
    el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))
    return found
  })
  expect(hasMime, 'crew row drag must not include the split-screen MIME').toBe(false)
})
