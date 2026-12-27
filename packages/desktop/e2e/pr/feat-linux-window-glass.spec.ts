import { expect, test } from '../fixtures'

// Linux window: the first row lines up with the system's own buttons, the crew tile is centred, and the frame is see-through with a solid fallback.
test.skip(process.platform !== 'linux', 'the Linux window frame')

const centre = (sel: string) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const b = el.getBoundingClientRect()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

test('the sidebar toggle is on top of the rail, centred over its tiles, and clickable', async ({ page }) => {
  await page.waitForSelector('.rail-tile.rail-bot')
  const got = await page.evaluate(() => {
    const b = document.querySelector('.rail-reveal')!.getBoundingClientRect(), t = document.querySelector('.rail-tile')!.getBoundingClientRect()
    const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    return { hit: !!top?.closest('.rail-reveal'), dx: b.x + b.width / 2 - (t.x + t.width / 2), cy: b.y + b.height / 2 }
  })
  expect(got.hit).toBe(true)
  expect(Math.abs(got.dx)).toBeLessThanOrEqual(1)
  expect(got.cy).toBe(19)
  await page.locator('.rail-reveal').click()
  await expect(page.locator('html')).toHaveAttribute('data-rail-hidden', /.*/)
  await page.locator('.rail-reveal').click()
  await expect(page.locator('html')).not.toHaveAttribute('data-rail-hidden', /.*/)
})

test('a crew icon is centred in its tile', async ({ page }) => {
  await page.waitForSelector('.rail-folder .crew-ava')
  const [ava, tile] = [await page.evaluate(centre, '.rail-folder .crew-ava'), await page.evaluate(centre, '.rail-folder')]
  expect(Math.abs(ava!.x - tile!.x)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(ava!.y - tile!.y)).toBeLessThanOrEqual(0.5)
})

test('the frame is see-through, the panel is solid, and the window draws its own corners', async ({ env, page }) => {
  await page.waitForSelector('.rail-tile')
  const look = () => page.evaluate(() => {
    const alpha = (sel: string) => { const c = document.createElement('canvas').getContext('2d')!; c.fillStyle = getComputedStyle(document.querySelector(sel)!).backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data[3]! / 255 }
    const root = document.documentElement
    return { cls: root.className, app: alpha('.app'), main: alpha('.main'), rail: alpha('.rail'), clip: getComputedStyle(document.body).clipPath, square: root.hasAttribute('data-square') }
  })
  const l = await look()
  expect(l.cls).toMatch(/\bvibrant\b/)
  expect(l.cls).toMatch(/\bbackdrop-clear\b/)
  expect(l.app).toBeGreaterThan(0.8)
  expect(l.app).toBeLessThan(0.95)
  expect(l.main).toBe(1)
  expect(l.rail).toBe(0)
  expect(l.clip).toContain('12px')
  await page.evaluate(() => document.documentElement.style.setProperty('--glass-p', '100'))
  expect((await look()).app).toBe(1)
  await env.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.isVisible())!.maximize() })
  await expect.poll(async () => (await look()).square).toBe(true)
  expect((await look()).clip).toBe('none')
})

test('the page draws the window buttons, clear of the layout buttons, and they work', async ({ env, page }) => {
  await page.waitForSelector('.win-ctl button')
  await env.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.isVisible())!.unmaximize() })
  const box = await page.evaluate(() => {
    const r = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect())
    const ctl = r('.win-ctl button'), lay = r('.tr-right .ui-btn'), plus = r('.stage-open')[0]!
    return { ctl: ctl.map((b) => b.y + b.height / 2), left: ctl[0]!.left, right: ctl[2]!.right, w: innerWidth, lay: lay.at(-1)!.right, layCy: lay[0]!.y + lay[0]!.height / 2, plusCy: plus.y + plus.height / 2 }
  })
  expect(box.ctl).toEqual([19, 19, 19])
  expect(box.lay).toBeLessThan(box.left)
  expect(box.right).toBeLessThan(box.w)
  expect(box.layCy).toBe(19)
  expect(box.plusCy).toBe(19)
  const max = () => env.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.isMaximized()))
  await page.getByRole('button', { name: 'Maximize' }).click()
  await expect.poll(max).toBe(true)
  await page.getByRole('button', { name: 'Restore' }).click()
  await expect.poll(max).toBe(false)
})
