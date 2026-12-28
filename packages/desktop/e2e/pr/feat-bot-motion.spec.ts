import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures'
import { shotPath } from '../shot'
import { showChat } from '../stage'

/** Where the character stands over `ms`: its own transform (viewBox units), read every frame. */
const track = (face: Locator, ms: number): Promise<{ y: number[]; rot: number[] }> => face.evaluate((svg, ms) => new Promise((done) => {
  const g = svg.querySelector('[data-c="g"]')!, y: number[] = [], rot: number[] = [], from = performance.now()
  const read = () => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/.exec(g.getAttribute('transform')!)!
    y.push(+m[2]!); rot.push(+m[3]!)
    if (performance.now() - from < ms) requestAnimationFrame(read); else done({ y, rot })
  }
  read()
}), ms)
const span = (v: number[]) => Math.max(...v) - Math.min(...v)
const away = (page: Page) => page.mouse.move(700, 300)

test('a Bot under the mouse looks up once and then stands still: no hop, no tilt of the tile', async ({ page }) => {
  await showChat(page)
  await page.locator('.rail .rail-bot').nth(1).click()
  const tile = page.locator('.rail .rail-bot').nth(3), face = tile.locator('svg.crewmate').first()
  await away(page)
  await expect(face).toHaveAttribute('data-mood', 'idle')
  await tile.hover()
  await expect(face).toHaveAttribute('data-mood', 'notice')
  await page.waitForTimeout(700) // the one stretch on arriving is over
  await tile.screenshot({ path: shotPath('bot-motion', 'hover.png') })
  const t = await track(face, 2600) // breathing moves it about 8 units (1px); the old hop came back every 1.2 s and rose 25
  expect(span(t.y), 'it does not hop').toBeLessThan(14)
  expect(span(t.rot), 'it does not rock').toBeLessThan(8)
  const [, b] = await tile.locator('.ava-rail').evaluate((e) => { const m = new DOMMatrix(getComputedStyle(e).transform); return [m.a, m.b] })
  expect(b, 'the tile is not turned').toBeCloseTo(0, 3)
  await away(page)
  await expect(face).toHaveAttribute('data-mood', 'idle')
})
