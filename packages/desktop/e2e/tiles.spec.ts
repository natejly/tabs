import type { Page } from '@playwright/test'
import { boxOf, expect, test } from './fixtures'

/**
 * Native HTML5 drag-and-drop cannot be driven by Playwright's mouse in Electron: dragstart fires, then the OS drag loop
 * swallows every further mouse event (page.mouse.move hangs). So the drag is replayed with DragEvents that share one DataTransfer.
 */
const rail = (page: Page, name: string) => page.locator(`.rail-tile[aria-label="${name}"]`)
const tile = (page: Page, name: string) => page.getByRole('group', { name: `${name} tile` })
const area = (page: Page) => page.locator('.chat-area')
const preview = (page: Page) => page.locator('.tile-drop-preview')
type Edge = 'left' | 'right' | 'top' | 'bottom'

/** Starts dragging a sidebar Bot and hovers (x, y); with `drop` it releases there, otherwise the drag stays open until `endDrag`. */
async function dragOnto(page: Page, name: string, to: { x: number; y: number }, drop = true) {
  const src = rail(page, name)
  await src.scrollIntoViewIfNeeded()
  const handle = await src.elementHandle()
  await page.evaluate(([el, x, y, drop]) => {
    const w = window as unknown as { __dt?: DataTransfer }
    const fire = (target: Element, type: string, init: { x?: number; y?: number } = {}) =>
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: w.__dt, clientX: init.x ?? 0, clientY: init.y ?? 0 }))
    w.__dt = new DataTransfer()
    fire(el as Element, 'dragstart')
    const over = document.elementFromPoint(x as number, y as number)!
    fire(over, 'dragenter', { x: x as number, y: y as number })
    fire(over, 'dragover', { x: x as number, y: y as number })
    if (drop) { fire(over, 'drop', { x: x as number, y: y as number }); fire(el as Element, 'dragend') }
  }, [handle, to.x, to.y, drop] as const)
}
const endDrag = (page: Page, name: string) =>
  rail(page, name).evaluate((el) => el.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true })))
/** A point 12px inside `edge` of the element (middle of the other axis). */
async function edgePoint(l: ReturnType<Page['locator']>, edge: Edge) {
  const b = await boxOf(l)
  return { x: edge === 'left' ? b.x + 12 : edge === 'right' ? b.x + b.width - 12 : b.x + b.width / 2, y: edge === 'top' ? b.y + 12 : edge === 'bottom' ? b.y + b.height - 12 : b.y + b.height / 2 }
}
/** Drops Bot `name` on the `edge` of `target` (a tile, or the plain chat area when omitted). */
async function drop(page: Page, name: string, edge: Edge, target?: string) {
  await dragOnto(page, name, await edgePoint(target ? tile(page, target) : area(page), edge))
}
const composer = (page: Page, name: string) => tile(page, name).locator('.composer textarea')

test.afterEach(({ env, size }) => env.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [size.width, size.height]))
test.beforeEach(async ({ page }) => {
  await rail(page, 'Bot 01').click()
  await expect(page.locator('.chat-area')).toBeVisible()
})

test('landing preview follows the nearest edge, drops build 2 then 3 tiles, each with its own composer and reply', async ({ page }) => {
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    await dragOnto(page, 'Bot 02', await edgePoint(area(page), edge), false)
    await expect(preview(page)).toHaveAttribute('data-zone', edge)
    const a = await boxOf(area(page)), p = await boxOf(preview(page))
    expect(edge === 'left' || edge === 'right' ? p.width : p.height).toBeCloseTo((edge === 'left' || edge === 'right' ? a.width : a.height) / 2, -1)
    await endDrag(page, 'Bot 02')
    await expect(preview(page)).toHaveCount(0)
  }
  await expect(page.locator('.tiles')).toHaveCount(0)
  await drop(page, 'Bot 02', 'right')
  await expect(page.locator('.tile')).toHaveCount(2)
  const [l, r] = [await boxOf(tile(page, 'Bot 01')), await boxOf(tile(page, 'Bot 02'))]
  expect(l.x).toBeLessThan(r.x)
  expect(Math.abs(l.y - r.y)).toBeLessThan(2)
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await expect(page.locator('.tile')).toHaveCount(3)
  const [t2, t5] = [await boxOf(tile(page, 'Bot 02')), await boxOf(tile(page, 'Bot 05'))]
  expect(t5.y).toBeGreaterThan(t2.y)
  expect(Math.abs(t5.x - t2.x)).toBeLessThan(2)
  // each tile has its own composer; a message shows (echo reply) only in its own tile
  await expect(page.locator('.tile .composer textarea')).toHaveCount(3)
  await composer(page, 'Bot 02').fill('zebra-marker-42')
  await composer(page, 'Bot 02').press('Enter')
  await expect(tile(page, 'Bot 02').getByText('zebra-marker-42').nth(1)).toBeVisible({ timeout: 20_000 }) // user message + echo
  await expect(tile(page, 'Bot 01').getByText('zebra-marker-42')).toHaveCount(0)
  await expect(tile(page, 'Bot 05').getByText('zebra-marker-42')).toHaveCount(0)
})

test('at most 4 tiles: a 5th drop shows no preview and does nothing', async ({ page, env }) => {
  // 4 tiles only stay side by side in a wide window (narrow ones collapse to tabs), so make sure it is
  await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1600, 1000))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1600)
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await drop(page, 'Bot 10', 'bottom', 'Bot 01')
  await expect(page.locator('.tile')).toHaveCount(4)
  await dragOnto(page, 'Bot 11', await edgePoint(tile(page, 'Bot 05'), 'right'), false)
  await expect(preview(page)).toHaveCount(0)
  await endDrag(page, 'Bot 11')
  await expect(page.locator('.tile')).toHaveCount(4)
  await expect(tile(page, 'Bot 11')).toHaveCount(0)
})

test('resize separator: drag and keyboard change the tile sizes', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  const sep = page.getByRole('separator', { name: 'Resize tiles' })
  await expect(sep).toBeVisible()
  const w0 = (await boxOf(tile(page, 'Bot 01'))).width
  const b = await boxOf(sep)
  const x = b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(x + (60 * i) / 6, y)
  await page.mouse.up()
  await expect.poll(async () => (await boxOf(tile(page, 'Bot 01'))).width).toBeGreaterThan(w0 + 30)
  const w1 = (await boxOf(tile(page, 'Bot 01'))).width
  await sep.focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await boxOf(tile(page, 'Bot 01'))).width).toBeLessThan(w1 - 10)
})

test('close and pop out from the tile header', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await tile(page, 'Bot 05').getByRole('button', { name: 'Close Bot 05' }).click()
  await expect(page.locator('.tile')).toHaveCount(2)
  await tile(page, 'Bot 02').getByRole('button', { name: 'Pop out Bot 02' }).click()
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText('Bot 02')
  await expect(page.locator('.composer textarea')).toHaveCount(1)
})

test('keyboard: Mod+Alt+Arrow / digit move focus to a tile and its composer, Mod+Alt+X closes', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  const focused = page.locator('.tile.focused')
  await tile(page, 'Bot 01').locator('.composer textarea').click()
  await expect(focused).toHaveAttribute('data-bot', /.+/)
  await expect(focused).toHaveCount(1)
  const is = async (name: string) => { await expect(tile(page, name)).toHaveClass(/focused/); await expect(composer(page, name)).toBeFocused() }
  await is('Bot 01')
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight')
  await is('Bot 02')
  await page.keyboard.press('ControlOrMeta+Alt+ArrowDown')
  await is('Bot 05')
  await page.keyboard.press('ControlOrMeta+Alt+ArrowLeft')
  await is('Bot 01')
  await page.keyboard.press('ControlOrMeta+Alt+3')
  await is('Bot 05')
  await page.keyboard.press('ControlOrMeta+Alt+1')
  await is('Bot 01')
  await page.keyboard.press('ControlOrMeta+Alt+x')
  await expect(page.locator('.tile')).toHaveCount(2)
  await expect(tile(page, 'Bot 01')).toHaveCount(0)
  await expect(focused).toHaveCount(1)
})

test('the layout survives a restart and shows again without selecting a tiled bot', async ({ page, boot }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await composer(page, 'Bot 05').click()
  const saved = await page.evaluate(() => localStorage.getItem('tiles.layout'))
  expect(saved).toBeTruthy()
  await boot()
  await expect(page.locator('.tile')).toHaveCount(3)
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('tiles.layout')))!)).toEqual(JSON.parse(saved!))
  await expect(tile(page, 'Bot 05')).toHaveClass(/focused/) // the focused tile's bot is reselected
})

test('narrow window: tiles collapse to a tab strip with one chat, and wide again restores the split', async ({ page, env }) => {
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await drop(page, 'Bot 02', 'right')
  const tabs = page.getByRole('tablist', { name: 'Tiled chats' })
  const resize = (w: number) => env.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [w, win.h])
  try {
    await resize(560)
    await expect(tabs).toBeVisible()
    await expect(page.locator('.tile')).toHaveCount(1)
    const other = page.locator('[data-bot-tab]:not([aria-selected="true"])')
    const name = (await other.textContent())!
    await other.click()
    await expect(tile(page, name)).toBeVisible()
    await expect(page.locator('.tile')).toHaveCount(1)
  } finally {
    await resize(win.w)
  }
  await expect(tabs).toHaveCount(win.w >= 1200 ? 0 : 1) // wide again: side by side (the small project is already tabbed)
})
