import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// AVA_ORBIT_SHOTS=<dir> also saves screenshots for review.
const SHOTS = process.env.AVA_ORBIT_SHOTS
const shot = async (l: Locator, name: string, info: { project: { name: string } }) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await l.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) } }

type Env = { url: string; token: string; fakeScript: string }
const POOL = [5, 10, 11, 12, 13, 14, 15, 16] // Bots with their own rail entry (6-9 sit in the seeded crew)
let nextBot = 0
const bot = () => `Bot ${String(POOL[nextBot++ % POOL.length]).padStart(2, '0')}`
const agents = (env: Env) => fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } }).then((r) => r.json() as Promise<{ id: string; name: string; isMain?: boolean }[]>)
const idOf = async (env: Env, name: string) => (await agents(env)).find((a) => a.name === name)!.id

let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'ava-orbit-hold': { match: 'ava orbit hold', tool: 'calendar_list', input: {}, holdMs: 45_000 }, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ page, env }) => { // the page is shared by the worker
  writeFileSync(env.fakeScript, before)
  await page.mouse.up().catch(() => {})
  await page.emulateMedia({ reducedMotion: null })
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})

/** Pose from the orbit layer's inline style; null when no inline transform is set. */
const pose = (ava: Locator) => ava.locator('.ava-orbit').evaluate((o) => {
  const t = (o as HTMLElement).style.transform
  if (!t) return null
  const m = /rotateX\((-?[\d.]+)deg\) rotateY\((-?[\d.]+)deg\)/.exec(t)
  return m ? { pitch: +m[1]!, yaw: +m[2]! } : null
})
const centre = async (l: Locator, hit = true) => {
  // a late layout shift would put the press beside the avatar: wait until the avatar is what sits under its own centre
  if (hit) await expect.poll(() => l.evaluate((e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e })).toBe(true)
  await expect.poll(async () => (await l.boundingBox()) !== null).toBe(true) // null while the row re-renders
  const b = (await l.boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }
}

async function gallery(page: Page) {
  await page.evaluate(() => { location.hash = '#rowers' })
  await page.reload()
  const ava = page.locator('.ava-gallery .ava[data-mood="idle"]')
  await expect(ava).toBeVisible()
  await expect(ava).toHaveAttribute('data-orbit', '')
  await ava.scrollIntoViewIfNeeded()
  await expect(ava).not.toHaveAttribute('data-off') // the observer clears this async; a tick that sees it snaps to rest
  return ava
}

test('gallery: hover turns the face toward the pointer by a few degrees, and leaving returns it', async ({ page }) => {
  const ava = await gallery(page)
  const c = await centre(ava)
  await page.mouse.move(c.x + 30, c.y - 30, { steps: 4 })
  // a stray OS pointer event on the real window can drop the hover, so these look-at polls re-assert the position each iteration
  await expect.poll(async () => { await page.mouse.move(c.x + 30, c.y - 30); const q = await pose(ava); return !!q && q.yaw > 3 && q.pitch > 2 }).toBe(true) // right and above centre look right and up
  const p = (await pose(ava))!
  expect(p.yaw).toBeLessThanOrEqual(10.01)
  expect(p.pitch).toBeLessThanOrEqual(6.01)
  await page.mouse.move(c.x - 30, c.y + 30, { steps: 4 })
  await expect.poll(async () => { await page.mouse.move(c.x - 30, c.y + 30); const q = await pose(ava); return !!q && q.yaw < -3 && q.pitch < -2 }).toBe(true)
  await page.mouse.move(c.x + 300, c.y + 200, { steps: 4 })
  await expect.poll(() => pose(ava)).toBeNull()
})

test('gallery: no rAF while idle: a settled pointer leaves no live avatar and no more frames than before', async ({ page }) => {
  const ava = await gallery(page)
  await page.evaluate(() => {
    const w = window as unknown as { __raf?: number }
    if (w.__raf !== undefined) return
    w.__raf = 0
    const orig = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => { w.__raf!++; return orig(cb) }
  })
  const rate = async (ms: number) => {
    const n0 = await page.evaluate(() => (window as any).__raf as number)
    await page.waitForTimeout(ms)
    return ((await page.evaluate(() => (window as any).__raf as number)) - n0) / (ms / 1000)
  }
  const base = await rate(1000)
  const c = await centre(ava)
  await page.mouse.move(c.x + 20, c.y, { steps: 4 })
  await expect.poll(async () => { await page.mouse.move(c.x + 20, c.y); return (await pose(ava))?.yaw ?? 0 }).toBeGreaterThan(2)
  await expect(page.locator('.ava[data-live]')).toHaveCount(0) // settled on the look-at target with a still pointer
  const after = await rate(1000)
  expect(after).toBeLessThanOrEqual(base + 5)
})

test('gallery: dragging clamps to 55/35 degrees, shows grabbing, and idle motion resumes after release', async ({ page }, info) => {
  const ava = await gallery(page)
  await shot(page.locator('.ava-gallery'), 'gallery-rest', info)
  const c = await centre(ava)
  await page.mouse.move(c.x, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x + 150, c.y - 80, { steps: 12 })
  await expect(ava).toHaveAttribute('data-drag', '')
  expect(await ava.evaluate((e) => getComputedStyle(e).cursor)).toBe('grabbing')
  await expect.poll(async () => { const p = await pose(ava); return !!p && p.yaw > 50 && p.pitch > 30 }).toBe(true)
  const p = (await pose(ava))!
  expect(p.yaw).toBeLessThanOrEqual(55.01)
  expect(p.pitch).toBeLessThanOrEqual(35.01)
  await shot(page.locator('.ava-gallery'), 'gallery-drag', info)
  expect(await ava.locator('.ava-body').evaluate((e) => e.getAnimations().every((a) => a.playState === 'paused'))).toBe(true)
  await page.mouse.up()
  await expect(ava).not.toHaveAttribute('data-drag', '')
  expect(await ava.evaluate((e) => getComputedStyle(e).cursor)).toBe('grab')
  await page.mouse.move(c.x + 400, c.y + 250)
  await expect.poll(() => pose(ava)).toBeNull()
  await expect(ava).not.toHaveAttribute('data-live', '')
  expect(await ava.locator('.ava-body').evaluate((e) => e.getAnimations().some((a) => a.playState === 'running'))).toBe(true)
})

test('gallery: dragging pauses every passive animation (working mood has its own persp and body loops)', async ({ page }) => {
  await page.evaluate(() => { location.hash = '#rowers' }); await page.reload()
  const ava = page.locator('.ava-gallery .ava[data-mood="working"]')
  await expect(ava).toBeVisible()
  await ava.scrollIntoViewIfNeeded()
  await expect(ava).not.toHaveAttribute('data-off')
  const states = () => ava.evaluate((e) => [...e.querySelectorAll('.ava-persp, .ava-body')].flatMap((x) => x.getAnimations().map((a) => a.playState)))
  expect((await states()).filter((x) => x === 'running').length, 'both layers animate at rest').toBe(2)
  const c = await centre(ava)
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + 60, c.y, { steps: 6 })
  await expect(ava).toHaveAttribute('data-drag', '')
  await expect.poll(async () => { const st = await states(); return st.length === 2 && st.every((x) => x === 'paused') }).toBe(true)
  await page.mouse.up()
  await expect.poll(async () => (await states()).filter((x) => x === 'running').length).toBe(2)
})

test('reduced motion: the avatar ignores the pointer', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const ava = page.locator('.ava-gallery .ava[data-mood="idle"]')
  await page.evaluate(() => { location.hash = '#rowers' }); await page.reload()
  await expect(ava).toBeVisible()
  await ava.scrollIntoViewIfNeeded()
  await expect(ava).not.toHaveAttribute('data-off')
  expect(await ava.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none')
  const c = await centre(ava, false)
  await page.mouse.move(c.x + 20, c.y - 20, { steps: 4 })
  await page.mouse.down(); await page.mouse.move(c.x + 120, c.y, { steps: 8 })
  await page.waitForTimeout(200) // a negative: give a wrongly attached handler time to act
  expect(await pose(ava)).toBeNull()
  await expect(page.locator('.ava[data-live], .ava[data-drag]')).toHaveCount(0)
  await page.mouse.up()
})

test('reduced motion turned on mid-hover or mid-drag drops the avatar to rest', async ({ page }) => {
  const ava = await gallery(page)
  await ava.scrollIntoViewIfNeeded()
  const c = await centre(ava)
  await page.mouse.move(c.x + 20, c.y - 20, { steps: 4 })
  await expect.poll(async () => (await pose(ava))?.yaw ?? 0).toBeGreaterThan(2)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => pose(ava)).toBeNull()
  await expect(page.locator('.ava[data-live]')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: null })
  await page.mouse.move(c.x, c.y, { steps: 4 })
  await page.mouse.down(); await page.mouse.move(c.x + 120, c.y, { steps: 8 })
  await expect(ava).toHaveAttribute('data-drag', '')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(ava).not.toHaveAttribute('data-drag')
  await expect.poll(() => pose(ava)).toBeNull()
  await page.mouse.up()
})

async function layout(page: Page, l: 'wide' | 'tile') {
  await page.evaluate((w) => localStorage.setItem('boathouse.railWidth', w), l === 'wide' ? '280' : '104')
  await page.reload(); await page.locator(l === 'wide' ? '.rail.wide' : '.rail:not(.wide)').waitFor()
}
async function openBot(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}
const spyDrag = (page: Page) => page.evaluate(() => { const w = window as any; w.__ds = 0; if (!w.__dsOn) { w.__dsOn = true; document.addEventListener('dragstart', () => { w.__ds++ }, true) } })
const dragStarts = (page: Page) => page.evaluate(() => (window as any).__ds as number)
const drag = async (page: Page, from: { x: number; y: number }, dx: number, dy: number) => {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 })
}

test('wide rail: dragging a row avatar orbits without a native drag or selecting; a click selects; the text still drags', async ({ page, env }, info) => {
  await layout(page, 'wide')
  const [name, other] = [bot(), bot()]
  const id = await idOf(env, name)
  await openBot(page, other) // another chat is current, so selection is visible
  const row = page.locator(`.rail-row[data-id="${id}"]`)
  await row.scrollIntoViewIfNeeded()
  const ava = row.locator('.ava-rail .ava')
  await expect(ava).not.toHaveAttribute('data-off')
  await spyDrag(page)
  const c = await centre(ava)
  await shot(row, 'rail-row-rest', info)
  await drag(page, c, 40, -20)
  await expect(ava).toHaveAttribute('data-drag', '')
  await shot(row, 'rail-row-drag', info)
  await expect.poll(async () => (await pose(ava))?.yaw ?? 0).toBeGreaterThan(10)
  await page.mouse.up()
  await expect(ava).not.toHaveAttribute('data-drag', '')
  expect(await dragStarts(page)).toBe(0)
  await expect(row).not.toHaveAttribute('aria-current', 'page') // the drag did not click the row
  await expect.poll(() => pose(ava)).toBeNull()

  await page.mouse.click(c.x, c.y)
  await expect(row).toHaveAttribute('aria-current', 'page')

  const row2 = page.locator(`.rail-row[data-id="${await idOf(env, bot())}"]`)
  await row2.scrollIntoViewIfNeeded()
  const t = await centre(row2.locator('.rail-row-txt b'))
  await spyDrag(page)
  await drag(page, t, 30, 30)
  await expect.poll(() => dragStarts(page)).toBeGreaterThan(0)
  await page.mouse.up()
})

test('collapsed rail: a tile avatar keeps the native reorder drag; the main tile orbits', async ({ page, env }) => {
  await layout(page, 'tile')
  const id = await idOf(env, bot())
  const tile = page.locator(`.rail-bot[data-id="${id}"]`)
  await tile.scrollIntoViewIfNeeded()
  const ava = tile.locator('.ava-rail .ava')
  await expect(ava).not.toHaveAttribute('data-off')
  await spyDrag(page)
  await drag(page, await centre(ava), 25, 25)
  await expect.poll(() => dragStarts(page)).toBeGreaterThan(0)
  await expect(ava).not.toHaveAttribute('data-drag', '')
  await page.mouse.up()

  const main = (await agents(env)).find((a) => a.isMain)!
  const mtile = page.locator(`.rail-bot[data-id="${main.id}"]`)
  await mtile.scrollIntoViewIfNeeded()
  const mava = mtile.locator('.ava-rail .ava')
  await spyDrag(page)
  await drag(page, await centre(mava), 25, -10)
  await expect(mava).toHaveAttribute('data-drag', '')
  expect(await dragStarts(page)).toBe(0)
  await page.mouse.up()
})

test('collapsed rail: a press that ends off the avatar leaves look-at working; a click nods and selects', async ({ page, env }) => {
  await layout(page, 'tile')
  const [name, other] = [bot(), bot()]
  const id = await idOf(env, name)
  await openBot(page, other)
  const tile = page.locator(`.rail-bot[data-id="${id}"]`)
  await tile.scrollIntoViewIfNeeded()
  const ava = tile.locator('.ava-rail .ava')
  await expect(ava).not.toHaveAttribute('data-off')
  const c = await centre(ava)
  // a plain click nods (the face dips) and still selects
  await ava.locator('.ava-orbit').evaluate((o) => {
    (window as any).__minP = 0
    new MutationObserver(() => { const m = /rotateX\((-?[\d.]+)deg\)/.exec((o as HTMLElement).style.transform); if (m) (window as any).__minP = Math.min((window as any).__minP, +m[1]!) }).observe(o, { attributes: true, attributeFilter: ['style'] })
  })
  await expect(tile).not.toHaveAttribute('aria-current', 'page')
  await page.mouse.click(c.x, c.y)
  await expect(tile).toHaveAttribute('aria-current', 'page')
  await expect.poll(() => page.evaluate(() => (window as any).__minP as number)).toBeLessThan(-0.5)

  // last: the native drag may drop into a split view, which is fine now
  await page.mouse.move(c.x, c.y); await page.mouse.down()
  await page.mouse.move(c.x + 300, c.y + 200, { steps: 6 }) // off the tile; no capture here
  await page.mouse.up()
  await page.mouse.move(c.x + c.w / 4, c.y - c.h / 4, { steps: 4 })
  await expect.poll(async () => { const q = await pose(ava); return !!q && q.yaw > 1 && q.pitch > 0.5 }).toBe(true)
  await page.mouse.move(c.x - 300, c.y + 200, { steps: 4 })
  await expect.poll(() => pose(ava)).toBeNull()
})

test('status-row mini: hover and drag orbit it without side effects; release clears', async ({ page, env }, info) => {
  await openBot(page, bot())
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('ava orbit hold'); await box.press('Enter')
  const ava = page.locator('.typing-row .ava-mini .ava')
  await expect(ava).toBeVisible({ timeout: 20_000 })
  await expect(ava).toHaveAttribute('data-orbit', '')
  await expect(ava).not.toHaveAttribute('data-off')
  const c = await centre(ava)
  await page.mouse.move(c.x + 6, c.y - 6, { steps: 4 })
  await expect.poll(async () => { const q = await pose(ava); return !!q && q.yaw > 1 && q.pitch > 0.5 }).toBe(true)
  await page.mouse.down(); await page.mouse.move(c.x + 60, c.y - 6, { steps: 8 })
  await expect(ava).toHaveAttribute('data-drag', '')
  await expect.poll(async () => (await pose(ava))?.yaw ?? 0).toBeGreaterThan(30)
  await shot(page.locator('.typing-row'), 'mini-drag', info)
  await page.mouse.up()
  await expect(ava).not.toHaveAttribute('data-drag', '')
  await expect(page.locator('.typing-row')).toHaveCount(1) // nothing else reacted: the turn is still running
  await expect(page.locator('.composer')).toBeVisible()
  await page.mouse.move(c.x + 300, c.y + 200, { steps: 4 })
  await expect.poll(() => pose(ava)).toBeNull()
  await expect(page.locator('.ava[data-live]')).toHaveCount(0)
})
