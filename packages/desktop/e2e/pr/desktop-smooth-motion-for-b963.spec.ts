import { expect, test } from '../fixtures'
import { openNewTab, openStagePanel, setLayout } from '../stage'

// Smooth motion for the sidebar, the Stage, tabs and list rows: transform/opacity only, layout lands at once, and an
// invisible (exited) surface never takes a click.
const COMPOSITE = new Set(['transform', 'translate', 'scale', 'rotate', 'opacity', 'visibility'])
const LAYOUT = /^(width|height|left|right|top|bottom|margin|padding|grid|flex|max-|min-|inset)/
// Transitions run on the frame clock, and an unfocused Electron window under a bare X display throttles frames to ~1Hz: keep the window rendering, and jump running transitions to their end where a test waits on one.
test.beforeEach(async ({ env }) => {
  await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) { w.webContents.setBackgroundThrottling(false); w.show(); w.focus() } })
})
const settle = (page: import('@playwright/test').Page) => page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish() } catch { /* infinite animations */ } }))
const props = (page: import('@playwright/test').Page, sel: string) => page.evaluate((s) => {
  const el = document.querySelector(s)
  return el ? getComputedStyle(el).transitionProperty.split(',').map((x) => x.trim()) : null
}, sel)

test('sidebar slides out and back; the hidden rail is never hit-testable', async ({ page }) => {
  const rail = page.locator('.rail')
  await expect(rail).toBeVisible()
  const box = (await rail.boundingBox())!
  const probe = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const hitsRail = () => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.rail'), probe)
  expect(await hitsRail()).toBe(true)

  // only composite properties move the rail
  const p = (await props(page, '.rail'))!
  expect(p.filter((x) => !COMPOSITE.has(x)), `rail transitions: ${p}`).toEqual([])

  for (let n = 0; n < 3; n++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))) // frames are ticking
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    // at once: no pointer events, and the layout has already given the width back
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.rail')!).pointerEvents)).toBe('none')
    expect(await page.evaluate(() => document.querySelector('.main')!.getBoundingClientRect().left)).toBeLessThan(20)
    const hidden = await page.evaluate(() => { const r = getComputedStyle(document.querySelector('.rail')!); return { w: document.querySelector('.rail')!.getBoundingClientRect().width, t: r.transitionProperty } })
    expect(hidden.w, 'the rail keeps its box (no width animation)').toBe(76)
    // after the exit: invisible, and nothing in its old area belongs to it
    await settle(page)
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.rail')!).visibility), { timeout: 3000 }).toBe('hidden')
    expect(await hitsRail()).toBe(false)
    await expect(rail).toBeHidden()

    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await expect(rail).toBeVisible()
    await settle(page)
    await expect.poll(() => page.evaluate(() => { const s = getComputedStyle(document.querySelector('.rail')!); return [s.opacity, s.translate] }), { timeout: 3000 }).toEqual(['1', 'none'])
    expect(await hitsRail()).toBe(true)
  }
})

test('the Stage leaves and returns on transform/opacity; a hidden Stage is inert', async ({ page }) => {
  await openStagePanel(page, 'Details')
  await setLayout(page, 'split') // a narrow window has the Stage take it: still "on"
  const stage = page.locator('.chat-stage .stage')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  const p = (await props(page, '.stage'))!
  expect(p.filter((x) => !COMPOSITE.has(x)), `stage transitions: ${p}`).toEqual([])
  const box = (await stage.boundingBox())!
  const probe = { x: box.x + box.width / 2, y: box.y + box.height / 2 }

  await setLayout(page, 'hidden') // Chat only: the Stage stays mounted, hidden
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await settle(page)
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.stage')!).visibility), { timeout: 3000 }).toBe('hidden')
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.stage'), probe)).toBe(false)
  const off = (await props(page, '.stage.off'))!
  expect(off.filter((x) => !COMPOSITE.has(x)), `stage.off transitions: ${off}`).toEqual([])

  await setLayout(page, 'split')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await settle(page)
  await expect.poll(() => page.evaluate(() => { const s = getComputedStyle(document.querySelector('.stage')!); return [s.opacity, s.translate, s.visibility] }), { timeout: 3000 }).toEqual(['1', 'none', 'visible'])
})

test('tabs: a new chip enters; a tab fades in the first time and is instant when you go back; no layout properties animate', async ({ page }) => {
  const tabFade = () => page.locator('.stage-item:not(.kept)').evaluate((el) => getComputedStyle(el).animationName)
  await page.keyboard.press('ControlOrMeta+i') // showing the Stage puts a New tab in it
  await expect(page.getByTestId('newtab')).toBeVisible()
  expect(await tabFade(), 'New tab, first time').toBe('tab-in')
  await openStagePanel(page, 'Details')
  expect(await tabFade(), 'Details, first time').toBe('tab-in')
  await openNewTab(page)
  const chips = page.locator('.top-rail .bs-tab')
  await expect(chips).toHaveCount(2)
  const tp = (await props(page, '.top-rail .bs-tab'))!
  expect(tp.filter((x) => LAYOUT.test(x)), `tab chip transitions: ${tp}`).toEqual([])
  expect(tp).toContain('opacity')
  expect(tp).toContain('translate')

  let returned = 0
  for (let n = 0; n < 5; n++) {
    await chips.nth(n % 2).click()
    await expect(chips.nth(n % 2)).toHaveClass(/\bon\b/)
    // one page is in front: it fades only if it was never behind another; a parked one never animates
    const front = await page.evaluate(() => [...document.querySelectorAll('.stage-item')].map((el) => ({ kept: el.classList.contains('kept'), seen: el.hasAttribute('data-seen'), anim: getComputedStyle(el).animationName })))
    const shown = front.filter((f) => !f.kept)
    expect(shown.length).toBeGreaterThan(0)
    for (const f of shown) expect(f.anim).toBe(f.seen ? 'none' : 'tab-in')
    returned += shown.filter((f) => f.anim === 'none').length
    expect(front.filter((f) => f.kept).every((f) => f.anim === 'none')).toBe(true)
  }
  expect(returned, 'going back to a mounted tab is instant').toBeGreaterThan(0)
})

test('popovers and dialogs (shared primitives) scale in on opacity and scale only', async ({ page }) => {
  await page.mouse.click(5, 500) // pointer input: the entrance is for pointer-opened surfaces
  const tp = await page.evaluate(() => {
    const out: Record<string, string[]> = {}
    for (const [k, css] of Object.entries({ pop: '.ui-pop', dialog: '.ui-dialog' })) {
      const el = document.createElement('div'); el.className = css.slice(1); document.body.appendChild(el)
      out[k] = getComputedStyle(el).transitionProperty.split(',').map((x) => x.trim()); el.remove()
    }
    return out
  })
  for (const [k, v] of Object.entries(tp)) expect(v.filter((x) => !COMPOSITE.has(x)), `${k}: ${v}`).toEqual([])
})

test('a Bot that joins the list fades in; the opening list does not', async ({ page, env }) => {
  await expect(page.locator('.rail-tile.rail-bot').first()).toBeVisible()
  expect(await page.locator('.rail-tile.enter').count(), 'the first paint of the list animates nothing').toBe(0)
  const r = await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Newcomer' }) })
  expect(r.ok).toBe(true)
  const id = ((await r.json()) as { id: string }).id
  try {
    await expect(page.locator('.rail-tile.rail-bot.enter')).toHaveCount(1)
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.rail-tile.enter')!).animationName)).toBe('row-rise')
    expect(await page.locator('.rail-tile.rail-bot').count()).toBeGreaterThan(5)
  } finally {
    await fetch(`${env.url}/api/agents/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${env.token}` } }).catch(() => {})
  }
})
