import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'

// Full layout: the pill drags anywhere over the Stage (a drag is not a click); the floating chat's corner button pins it open and, pinned, its grip drags it.
const SHOTS = '/Users/natejly/Desktop/personal-agent/wt-pill-pin/.qa-shots'
const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

test('full layout: drag the pill, pin the chat open, drag it, unpin', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  test.skip(vp.width < 1000, 'a narrow window has no pill')
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${theme}-${n}.png` })
  await page.evaluate(() => { localStorage.removeItem('boathouse.pillPos'); localStorage.removeItem('boathouse.chatWindowPos') })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(10).click()
  const pill = page.getByTestId('full-pill'), drawer = page.locator('.cs-chat.strip.drawer'), win = page.locator('.cs-chat.strip .cs-chat-in')
  const enter = async () => { // the app may already be in full from an earlier spec in this worker
    if (await pill.isVisible().catch(() => false)) return
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await page.getByTestId('fullscreen').click()
  }
  await enter()
  await expect(pill).toBeVisible(); await page.waitForTimeout(1500) // a new reply bumps the pill (a 420ms transform animation) as the Bot's state arrives
  const stage = (await page.locator('aside.stage').boundingBox())!

  // a drag moves the pill, opens nothing, and stays inside the Stage
  const p0 = (await pill.boundingBox())!, c0 = centre(p0)
  await page.mouse.move(c0.x, c0.y); await page.mouse.down()
  await page.mouse.move(c0.x - 3, c0.y, { steps: 2 }) // under the threshold: still a click
  await page.mouse.move(c0.x - 300, c0.y - 200, { steps: 8 }); await page.mouse.up()
  await page.waitForTimeout(400)
  await expect(drawer).toHaveCount(0)
  const p1 = (await pill.boundingBox())!
  expect(Math.abs(centre(p1).x - (c0.x - 300))).toBeLessThan(3); expect(Math.abs(centre(p1).y - (c0.y - 200))).toBeLessThan(3) // centres: the pill's width may still change
  const c1 = centre(p1)
  await page.mouse.move(c1.x, c1.y); await page.mouse.down(); await page.mouse.move(-500, -500, { steps: 6 }); await page.mouse.up() // far outside: clamped to the Stage
  const p2 = (await pill.boundingBox())!
  expect(p2.x).toBeGreaterThanOrEqual(stage.x - 4); expect(p2.y).toBeGreaterThanOrEqual(stage.y - 4)
  const at = centre(p2)
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(c0.x - 300, c0.y - 200, { steps: 8 }); await page.mouse.up()
  await expect(pill).toHaveCSS('opacity', '1')
  await shot('pill-moved')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(10).click()
  await enter()
  await expect(pill).toBeVisible()
  const p3 = (await pill.boundingBox())!
  expect(Math.abs(centre(p3).x - (c0.x - 300))).toBeLessThan(40) // remembered across a reload

  // a plain click still opens; the corner button is Pin open
  await pill.click()
  await expect(win).toBeVisible()
  const pin = page.getByRole('button', { name: 'Pin open' })
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await pin.click()
  const unpin = page.getByRole('button', { name: 'Unpin' })
  await expect(unpin).toHaveAttribute('aria-pressed', 'true')

  // pinned: an outside press and Esc leave it open; its grip drags it
  await page.locator('.top-rail').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  await expect(win).toBeVisible()
  const w0 = (await win.boundingBox())!, g = centre((await page.getByTestId('chat-grip').boundingBox())!)
  await page.mouse.move(g.x, g.y); await page.mouse.down(); await page.mouse.move(g.x - 60, g.y - 40, { steps: 6 }); await page.mouse.up()
  const w1 = (await win.boundingBox())!
  expect(Math.abs(w1.x - (w0.x - 60))).toBeLessThan(3); expect(Math.abs(w1.y - (w0.y - 40))).toBeLessThan(3)
  await expect(win).toBeVisible()
  await shot('chat-pinned')

  // unpinned: the old behaviour (an outside press collapses)
  await unpin.click()
  await expect(page.getByRole('button', { name: 'Pin open' })).toHaveAttribute('aria-pressed', 'false')
  await page.locator('.top-rail').click({ position: { x: 4, y: 4 } })
  await expect(drawer).toHaveCount(0)
})
