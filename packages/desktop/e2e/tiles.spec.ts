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

test.afterEach(({ env, size }) => env.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [size.width, size.height]))
test.beforeEach(async ({ page }) => {
  await rail(page, 'Bot 01').click()
  await expect(page.locator('.chat-area')).toBeVisible()
})

test('landing preview follows the nearest edge, drops build 2 then 3 tiles, each with its own composer and reply', async ({ page }) => {
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    await dragOnto(page, 'Bot 02', await edgePoint(area(page), edge), false)
    await expect(preview(page)).toHaveAttribute('data-zone', edge)
    await expect(page.locator('.chat-area.drop-target')).toBeVisible()
    // offsetWidth ignores the entrance scale (transform), which shrinks the bounding box for ~480ms
    const a = await area(page).evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }))
    const p = await preview(page).evaluate((el) => ({ width: el.offsetWidth, height: el.offsetHeight }))
    expect(edge === 'left' || edge === 'right' ? p.width : p.height).toBeCloseTo((edge === 'left' || edge === 'right' ? a.width : a.height) / 2, -1)
    await endDrag(page, 'Bot 02')
    await expect(preview(page)).toHaveCount(0)
  }
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toHaveCount(1)
  await drop(page, 'Bot 02', 'right')
  await expect(page.locator('.tile')).toHaveCount(2)
  const [l, r] = [await boxOf(tile(page, 'Bot 01')), await boxOf(tile(page, 'Bot 02'))]
  expect(l.x).toBeLessThan(r.x)
  expect(Math.abs(l.y - r.y)).toBeLessThan(2)
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile.drop-target')).toHaveCount(0)
  await expect.poll(() => page.locator('.tile-stage').getAttribute('data-shape')).toMatch(/^[1-9]x[1-9]$/)
  const shape = await page.locator('.tile-stage').getAttribute('data-shape')
  const [cols, rows] = shape!.split('x').map(Number)
  expect(cols! * rows!).toBeGreaterThanOrEqual(3)
  // each tile has its own composer; a message shows (echo reply) only in its own tile
  await expect(page.locator('.tile .composer textarea')).toHaveCount(3)
  await composer(page, 'Bot 02').fill('zebra-marker-42')
  await composer(page, 'Bot 02').press('Enter')
  await expect(tile(page, 'Bot 02').getByText('zebra-marker-42').nth(1)).toBeVisible({ timeout: 20_000 }) // user message + echo
  await expect(tile(page, 'Bot 01').getByText('zebra-marker-42')).toHaveCount(0)
  await expect(tile(page, 'Bot 05').getByText('zebra-marker-42')).toHaveCount(0)
})

test('six tiles rebalance, and every close button matches', async ({ page, env }) => {
  await env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1600, 1000))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1600)
  await drop(page, 'Bot 02', 'right')
  // Bot 06–09 live in the seed crew, so they are a folder, not rail tiles.
  for (const name of ['Bot 05', 'Bot 10', 'Bot 11', 'Bot 12']) await drop(page, name, 'right', 'Bot 01')
  await expect(page.locator('.tile')).toHaveCount(6)
  await expect.poll(() => page.locator('.tile-stage').getAttribute('data-shape')).toMatch(/^[2-9]x[2-9]$/)
  const sixth = await page.locator('.tile').nth(5).getAttribute('data-bot')
  await page.keyboard.press('ControlOrMeta+Alt+6')
  await expect(page.locator('.tile.focused')).toHaveAttribute('data-bot', sixth!)
  const boxes = await page.locator('.tile-close').evaluateAll((els) => els.map((e) => {
    const s = getComputedStyle(e)
    return `${s.width} ${s.height} ${s.position} ${s.top} ${s.right}`
  }))
  expect(boxes).toHaveLength(6)
  expect(new Set(boxes).size).toBe(1)
  expect(boxes[0]).toBe('28px 28px static auto auto') // in the chat header since fd0a750b (absolute overlays covered the right panel's close X)
  const first = page.locator('.tile-close').first()
  const idle = await first.evaluate((e) => getComputedStyle(e).backgroundColor)
  await first.hover()
  await expect.poll(() => first.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(idle)
  await expect(page.locator('.tip', { hasText: 'Close tile' })).toBeVisible()
  // element.focus({ focusVisible }) is ignored in this Electron, so Tab from the button just before it.
  await first.evaluate((e) => {
    const start = document.createElement('button')
    start.type = 'button'
    start.className = 'qa-focus-start'
    start.tabIndex = 0
    e.before(start)
    start.focus()
  })
  await page.keyboard.press('Tab')
  await expect.poll(() => first.evaluate((e) => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none')).toBe(true)
  await page.evaluate(() => document.querySelector('.qa-focus-start')?.remove())
})

test('minimize and restore collapse a tile to a chip and bring it back', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await tile(page, 'Bot 02').getByRole('button', { name: 'Minimize Bot 02' }).click()
  await expect(tile(page, 'Bot 02')).toHaveCount(0)
  await expect(page.locator('.tile')).toHaveCount(2)
  const chip = page.getByRole('button', { name: 'Restore Bot 02' })
  await expect(chip).toBeVisible()
  await expect(page.locator('.tile-chip .tile-close')).toHaveCount(1)
  await chip.click()
  await expect(tile(page, 'Bot 02')).toBeVisible()
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile-chip')).toHaveCount(0)
})

test('exit split screen from the button and from Escape', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await page.getByRole('button', { name: 'Exit split screen' }).click()
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.locator('.chat-float')).toBeVisible() // single chat: no title bar, just the floating pane toggle
  await expect(page.locator('.composer textarea')).toHaveCount(1)
  await drop(page, 'Bot 05', 'right')
  await expect(page.locator('.tile')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.locator('.composer textarea')).toHaveCount(1)
})

test('adding a tile rebalances rows and columns', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await expect.poll(() => page.locator('.tile-stage').getAttribute('data-shape')).toMatch(/^[1-9]x[1-9]$/)
  const shape2 = await page.locator('.tile-stage').getAttribute('data-shape')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile-stage')).not.toHaveAttribute('data-shape', shape2!)
  await expect(page.getByRole('separator', { name: 'Resize tiles' })).toHaveCount(0)
})

test('close and pop out', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await tile(page, 'Bot 05').getByRole('button', { name: 'Close Bot 05' }).click()
  await expect(page.locator('.tile')).toHaveCount(2)
  await tile(page, 'Bot 02').getByRole('button', { name: 'Pop out Bot 02' }).click()
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.getByPlaceholder('Message Bot 02…')).toBeVisible()
  await expect(page.locator('.composer textarea')).toHaveCount(1)
})

test('keyboard: Mod+Alt+Arrow moves to the geometric neighbour, digits pick reading order, Mod+Alt+X closes', async ({ page }) => {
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

test('narrow window keeps both tiles (scroll or compact) instead of a tab strip', async ({ page, env }) => {
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  await drop(page, 'Bot 02', 'right')
  const resize = (w: number) => env.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [w, win.h])
  try {
    await resize(560)
    await expect(page.getByRole('tablist', { name: 'Tiled chats' })).toHaveCount(0)
    await expect(page.locator('.tile')).toHaveCount(2)
    await expect(page.locator('.tile-stage')).toHaveAttribute('data-scroll', /0|1/)
  } finally {
    await resize(win.w)
  }
  await expect(page.locator('.tile')).toHaveCount(2)
  await expect(page.getByRole('tablist', { name: 'Tiled chats' })).toHaveCount(0)
})

/** macOS drops clicks on anything inside a drag region unless it is marked no-drag; Playwright's synthetic clicks don't, so check both. */
const region = (l: ReturnType<Page['locator']>) => l.evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region') || getComputedStyle(e).getPropertyValue('app-region'))
const onTop = (l: ReturnType<Page['locator']>) => l.evaluate((e) => { const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (hit === e || e.contains(hit)) ? true : `${hit?.tagName}.${typeof hit?.className === 'string' ? hit.className : ''} at ${Math.round(r.x)},${Math.round(r.y)}` })

test('split view: close, minimize and pop out are clickable (not drag regions, not covered)', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await drop(page, 'Bot 05', 'bottom', 'Bot 02')
  await expect(page.locator('.tile')).toHaveCount(3)
  for (const name of ['Bot 01', 'Bot 02', 'Bot 05']) {
    for (const label of [`Close ${name}`, `Minimize ${name}`, `Pop out ${name}`]) {
      const b = tile(page, name).getByRole('button', { name: label })
      expect(await region(b), label).toBe('no-drag')
      await expect.poll(() => onTop(b), { message: `${label} is covered` }).toBe(true) // waits out the tile view transition
    }
  }
  await tile(page, 'Bot 05').getByRole('button', { name: 'Minimize Bot 05' }).click()
  await expect(page.locator('.tile')).toHaveCount(2)
  await tile(page, 'Bot 01').getByRole('button', { name: 'Close Bot 01' }).click()
  await expect(tile(page, 'Bot 01')).toHaveCount(0)
})

test('split view: pop out leaves the split', async ({ page }) => {
  await drop(page, 'Bot 02', 'right')
  await tile(page, 'Bot 02').getByRole('button', { name: 'Pop out Bot 02' }).click()
  await expect(page.locator('.tiles')).toHaveCount(0)
  await expect(page.getByPlaceholder('Message Bot 02…')).toBeVisible()
})
