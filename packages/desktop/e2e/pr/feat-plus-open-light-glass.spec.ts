import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { dismissAddress } from '../stage'

// The top rail's new-tab control is icon-only (a quiet +); the light theme's frame and top rail are translucent like dark's.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/plus-light-glass'

test('+ is icon-only with a name, opens a new tab; light frame and rail are translucent', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  const rail = page.locator('.top-rail')
  if ((await rail.getAttribute('data-layout')) === 'hidden') await rail.getByRole('button', { name: /^Layout/ }).click() // chat only -> the panel opens
  await expect(rail).not.toHaveAttribute('data-layout', 'hidden')
  const plus = rail.getByRole('button', { name: 'New tab', exact: true })
  await expect(plus).toHaveCount(1)
  await expect(plus).toHaveClass(/stage-open/)
  expect(((await plus.innerText()) ?? '').trim()).toBe('') // no visible text
  await expect(plus.locator('svg')).toBeVisible()
  const box = (await plus.boundingBox())!
  expect(box.width).toBe(28); expect(box.height).toBe(28)
  expect(await plus.evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/rgba?\(0, 0, 0, 0\)|transparent/) // quiet, not primary-filled
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-rail.png`, clip: { x: 0, y: 0, width: vp.width, height: 120 } })
  await plus.click()
  await expect(page.locator('.stage-item[data-kind="newtab"]')).toHaveCount(1)

  // Tabs keep one width: open two more, click each, no chip changes width.
  for (let i = 0; i < 3; i++) {
    await plus.click()
    const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter')
    await dismissAddress(page)
  }
  const chips = rail.locator('.bs-tab')
  const widths = async () => (await chips.evaluateAll((es) => es.map((e) => e.getBoundingClientRect().width)))
  expect(await chips.count()).toBeGreaterThanOrEqual(2)
  const narrow = (await page.locator('.chat-stage[data-narrow]').count()) > 0
  const before = await widths()
  for (let i = 0; i < await chips.count(); i++) {
    await chips.nth(i).click({ position: { x: 20, y: 14 } })
    const w = await widths()
    expect(w.length).toBe(before.length)
    if (narrow) continue // a narrow window shows inactive chips as 40px icons by design (browserstrip.css); only the wide layout keeps one width
    w.forEach((x, j) => expect(Math.abs(x - before[j]), `chip ${j} after clicking ${i}`).toBeLessThanOrEqual(1))
  }
  // The top-right x closes the panel like the shortcut, and is there only while it is open.
  const close = rail.getByRole('button', { name: 'Close panel', exact: true })
  await expect(close).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-rail-tabs.png`, clip: { x: 0, y: 0, width: vp.width, height: 120 } })
  await close.click()
  await expect(page.locator('.top-rail[data-layout="hidden"]')).toHaveCount(1)
  await expect(close).toHaveCount(0)

  // Translucency (the fixture is not native vibrancy, so check the tokens and the rail's alpha).
  const t = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.app')!)
    return { tint: parseFloat(cs.getPropertyValue('--frame-tint')), rail: getComputedStyle(document.querySelector('.top-rail')!).backgroundColor }
  })
  const alpha = t.rail === 'rgba(0, 0, 0, 0)' || t.rail === 'transparent' ? 0 : Number(/\/\s*([\d.]+)\)/.exec(t.rail)?.[1] ?? 1)
  console.log(`${theme}: --frame-tint ${t.tint}% top-rail bg ${t.rail}`)
  expect(t.tint).toBeLessThanOrEqual(65) // dark is 65; light was 78
  expect(t.tint).toBeGreaterThanOrEqual(52) // the contrast floor in styles.css
  expect(alpha, 'the rail itself is clear: it sits on the translucent frame (#1115)').toBe(0)
})
