import { boxOf, expect, test } from '../fixtures'

/** Wide-sidebar rows must be split-screen drag sources (regression: only icon-rail tiles were). Synthetic DragEvents: see tiles.spec.ts. */
for (const dev of [false, true]) {
  test(`wide sidebar row drags into the chat to split (Dev mode ${dev ? 'on' : 'off'})`, async ({ page }) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
    const sw = page.getByRole('switch', { name: 'Dev mode' })
    if ((await sw.getAttribute('aria-checked') === 'true') !== dev) await sw.click()
    await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
    await page.reload()
    await page.locator('.rail.wide').waitFor()
    const row = (n: string) => page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: new RegExp(`^${n}$`) }) })
    await row('Bot 01').click()
    const area = page.locator('.chat-area')
    await expect(area).toBeVisible()
    await expect(row('Bot 02')).toHaveAttribute('draggable', 'true')
    const b = await boxOf(area), x = b.x + b.width - 12, y = b.y + b.height / 2
    const src = await row('Bot 02').elementHandle()
    await page.evaluate(([el, x, y]) => {
      const dt = new DataTransfer()
      const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x as number, clientY: y as number }))
      fire(el as Element, 'dragstart')
      const over = document.elementFromPoint(x as number, y as number)!
      fire(over, 'dragenter'); fire(over, 'dragover')
      ;(window as unknown as { __over: Element }).__over = over
      ;(window as unknown as { __fire: typeof fire }).__fire = fire
    }, [src, x, y] as const)
    await expect(page.locator('.tile-drop-preview')).toHaveAttribute('data-zone', 'right')
    await expect(page.locator('.chat-area.drop-target')).toBeVisible()
    await page.evaluate(([el]) => {
      const w = window as unknown as { __over: Element; __fire: (t: Element, type: string) => void }
      w.__fire(w.__over, 'drop'); w.__fire(el as Element, 'dragend')
    }, [src] as const)
    await expect(page.locator('.tile')).toHaveCount(2)
  })
}
