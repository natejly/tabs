import { expect, test, SHOWN_CHAT } from '../fixtures'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// STATUS_SHIMMER_SHOTS=<dir> saves screenshots of the status line mid-sweep.
const SHOTS = process.env.STATUS_SHIMMER_SHOTS
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'shimmer hold': { match: 'shimmer hold', tool: 'calendar_list', input: {}, holdMs: 30_000 }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ page, env }) => { writeFileSync(env.fakeScript, before); await page.emulateMedia({ reducedMotion: null }) })

test('the in-chat status text shimmers with a neutral band, and is static text under reduced motion', async ({ page, theme }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 07'); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('shimmer hold'); await box.press('Enter')
  const line = page.locator(`${SHOWN_CHAT} .typing-row .activity-line.shimmer`)
  await expect(line).toBeVisible({ timeout: 20_000 })
  const info = await line.evaluate((el) => ({ anims: el.getAnimations().map((a) => (a as CSSAnimation).animationName), img: getComputedStyle(el).backgroundImage, fill: getComputedStyle(el).webkitTextFillColor }))
  expect(info.anims).toContain('shimmer-text')
  expect(info.img).toContain('linear-gradient')
  expect(info.img).not.toContain('--bot')
  expect(info.fill).toBe('rgba(0, 0, 0, 0)')
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    // Park the sweep with the band mid-text, then screenshot the row.
    const box = await line.evaluate((el) => { for (const a of el.getAnimations()) { if ((a as CSSAnimation).animationName === 'shimmer-text') { a.pause(); a.currentTime = 1000 } } const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })
    await page.screenshot({ path: `${SHOTS}/status-shimmer-${theme}.png`, clip: { x: Math.max(0, box.x - 48), y: Math.max(0, box.y - 12), width: box.width + 96, height: box.height + 24 } })
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const calm = () => line.evaluate((el) => ({ anims: el.getAnimations().map((a) => (a as CSSAnimation).animationName).filter((n) => n === 'shimmer-text'), img: getComputedStyle(el).backgroundImage, fill: getComputedStyle(el).webkitTextFillColor }))
  await expect.poll(async () => (await calm()).anims).toEqual([])
  const c = await calm()
  expect(c.img).toBe('none')
  expect(c.fill).not.toBe('rgba(0, 0, 0, 0)')
})
