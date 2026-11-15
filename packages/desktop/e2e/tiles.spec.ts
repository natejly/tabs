import type { Page } from '@playwright/test'
import { boxOf, expect, setMainSize, test } from './fixtures'

/**
 * Native HTML5 drag-and-drop cannot be driven by Playwright's mouse in Electron: dragstart fires, then the OS drag loop
 * swallows every further mouse event (page.mouse.move hangs). So the drag is replayed with DragEvents that share one DataTransfer.
 */
const rail = (page: Page, name: string) => page.locator(`.rail-tile[aria-label="${name}"]`)
const tile = (page: Page, name: string) => page.getByRole('group', { name: `${name} tile` })
const area = (page: Page) => page.locator('.wb-stage')
const preview = (page: Page) => page.locator('.tile-drop-preview')
type Edge = 'left' | 'right' | 'top' | 'bottom'

/** Starts dragging a sidebar Bot and hovers (x, y); with `drop` it releases there, otherwise the drag stays open until `endDrag`. */
async function dragOnto(page: Page, name: string, to: { x: number; y: number }, drop = true) {
  const src = rail(page, name)
  await src.scrollIntoViewIfNeeded()
  const handle = await src.elementHandle()
  // A tile view transition puts the root on top of everything, so elementFromPoint would miss the drop target; wait it out.
  await page.waitForFunction(([x, y]) => { const e = document.elementFromPoint(x!, y!); return !!e && e !== document.documentElement }, [to.x, to.y])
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

test.afterEach(({ env, page, size }) => setMainSize(env.app, page, size.width, size.height))
test.beforeEach(async ({ page }) => {
  await rail(page, 'Bot 01').click()
  await expect(page.locator('.wb-stage')).toBeVisible()
})

// Split panes (workbench). Rewritten for the pane model: #828 Main chats are pane sources, #835 no focus ring / no chat-pane close button (a pane closes from its tab or Mod+Alt+X),
// #836 compact header, MAX_PANES = 4, below NARROW (900px) only one pane shows. The pre-workbench tile stage (data-shape, Pop out, tiles.layout) is gone; tab/pane persistence is covered by feat-workbench-tabs.
const panes = (page: Page) => page.locator('.wb-stage.tiles .tile.wb-pane')

test('landing preview follows the nearest edge, drops build 2 then 3 panes, each with its own composer and reply', async ({ page, size }) => {
  test.skip(size.width < 1000, 'below 900px the workbench shows one pane (rail drops open instead of splitting)')
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    await dragOnto(page, 'Bot 02', await edgePoint(area(page), edge), false)
    await expect(preview(page)).toHaveAttribute('data-zone', edge)
    // offsetWidth ignores the entrance scale (transform), which shrinks the bounding box for ~480ms
    const a = await area(page).evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }))
    const p = await preview(page).evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }))
    expect(edge === 'left' || edge === 'right' ? p.width : p.height).toBeCloseTo((edge === 'left' || edge === 'right' ? a.width : a.height) / 2, -1)
    await endDrag(page, 'Bot 02')
    await expect(preview(page)).toHaveCount(0)
  }
  await expect(panes(page)).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toHaveCount(1)
  await drop(page, 'Bot 02', 'right')
  await expect(panes(page)).toHaveCount(2)
  const [l, r] = [await boxOf(tile(page, 'Bot 01')), await boxOf(tile(page, 'Bot 02'))]
  expect(l.x).toBeLessThan(r.x)
  expect(Math.abs(l.y - r.y)).toBeLessThan(2)
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await expect(panes(page)).toHaveCount(3)
  await expect(page.locator('.tile.drop-target')).toHaveCount(0)
  await expect(page.locator('.tile .composer textarea')).toHaveCount(3)
  await composer(page, 'Bot 02').fill('zebra-marker-42')
  await composer(page, 'Bot 02').press('Enter')
  await expect(tile(page, 'Bot 02').getByText('zebra-marker-42').nth(1)).toBeVisible({ timeout: 20_000 }) // user message + echo
  await expect(tile(page, 'Bot 01').getByText('zebra-marker-42')).toHaveCount(0)
  await expect(tile(page, 'Bot 05').getByText('zebra-marker-42')).toHaveCount(0)
})

test('panes cap at four; the fifth drop is refused', async ({ page, size }) => {
  test.skip(size.width < 1000, 'one pane below 900px')
  await drop(page, 'Bot 02', 'right')
  // Bot 06-09 live in the seed crew, so they are a folder, not rail tiles.
  for (const name of ['Bot 05', 'Bot 10']) await drop(page, name, 'right', 'Bot 01')
  await expect(panes(page)).toHaveCount(4)
  await dragOnto(page, 'Bot 11', await edgePoint(tile(page, 'Bot 01'), 'right'), false)
  await expect(preview(page)).toHaveCount(0)
  await endDrag(page, 'Bot 11')
  await expect(panes(page)).toHaveCount(4)
})

test('keyboard: Mod+Alt+Arrow moves to the geometric neighbour, digits pick reading order, Mod+Alt+X closes', async ({ page, size }) => {
  test.skip(size.width < 1000, 'one pane below 900px')
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  const focused = page.locator('.tile.focused')
  await tile(page, 'Bot 01').locator('.composer textarea').click()
  await expect(focused).toHaveCount(1)
  const is = async (name: string) => { await expect(tile(page, name)).toHaveClass(/focused/); await expect(composer(page, name)).toBeFocused() }
  await is('Bot 01')
  const names = ['Bot 01', 'Bot 02', 'Bot 05'] as const
  const rects = []
  for (const name of names) rects.push({ name, ...(await boxOf(tile(page, name))) })
  const nearest = (from: string, dir: 'left' | 'right' | 'top' | 'bottom') => {
    const f = rects.find((r) => r.name === from)!
    const cx = f.x + f.width / 2, cy = f.y + f.height / 2
    let best: string | null = null, bestScore = Infinity
    for (const r of rects) {
      if (r.name === from) continue
      const dx = r.x + r.width / 2 - cx, dy = r.y + r.height / 2 - cy
      const [main, cross] = dir === 'left' || dir === 'right' ? [dx * (dir === 'left' ? -1 : 1), Math.abs(dy)] : [dy * (dir === 'top' ? -1 : 1), Math.abs(dx)]
      if (main <= 0) continue
      const score = main + cross * 2
      if (score < bestScore) { bestScore = score; best = r.name }
    }
    return best
  }
  const right = nearest('Bot 01', 'right') ?? nearest('Bot 01', 'bottom')
  expect(right).toBeTruthy()
  await page.keyboard.press(`ControlOrMeta+Alt+${right === nearest('Bot 01', 'right') ? 'ArrowRight' : 'ArrowDown'}`)
  await is(right!)
  await page.keyboard.press('ControlOrMeta+Alt+3')
  await is('Bot 05')
  await page.keyboard.press('ControlOrMeta+Alt+1')
  await is('Bot 01')
  await page.keyboard.press('ControlOrMeta+Alt+x')
  await expect(panes(page)).toHaveCount(2)
  await expect(tile(page, 'Bot 01')).toHaveCount(0)
  await expect(focused).toHaveCount(1)
})

test('Escape leaves the split, and closing a pane from the keyboard down to one returns to a single chat', async ({ page, size }) => {
  test.skip(size.width < 1000, 'one pane below 900px')
  await drop(page, 'Bot 02', 'right')
  await expect(panes(page)).toHaveCount(2)
  await tile(page, 'Bot 02').locator('.composer textarea').click()
  await page.keyboard.press('ControlOrMeta+Alt+x')
  await expect(panes(page)).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toHaveCount(1)
  await drop(page, 'Bot 05', 'right')
  await expect(panes(page)).toHaveCount(2)
  await page.locator('.wb-stage').press('Escape')
  await expect(panes(page)).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toHaveCount(1)
})

test('narrow window shows one pane (no tab strip of panes), and the split returns when it widens', async ({ page, env }) => {
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  test.skip(win.w < 1000, 'already narrow')
  await drop(page, 'Bot 02', 'right')
  await expect(panes(page)).toHaveCount(2)
  const resize = (w: number) => setMainSize(env.app, page, w, win.h)
  try {
    await resize(560)
    await expect(panes(page)).toHaveCount(0)
    await expect(page.locator('.composer textarea')).toHaveCount(1)
  } finally {
    await resize(win.w)
  }
  await expect(panes(page)).toHaveCount(2)
})
