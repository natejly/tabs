import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = process.env.CHROME_TABS_SHOTS ?? '/Users/natejly/Desktop/personal-agent/cursor-runs/chrome-tabs-shots'

test('Chrome-style workbench tabs retain tab actions while compressing around the active tab', async ({ page, env }, info) => {
  const bots = await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string }[]
  const owner = bots[0]!, bot = bots[1]!
  const tabs = Array.from({ length: 60 }, (_, i) => ({
    id: `new:tab-${i}`,
    kind: 'new',
    ref: `tab-${i}`,
    botId: i === 8 ? bot.id : owner.id,
    title: i === 8 ? 'Bot browser: fixture page' : `A long workbench tab title ${i + 1}`,
  }))
  tabs[8] = { id: 'browser:bot:fixture', kind: 'browser', ref: 'fixture', botId: bot.id, title: 'Fixture page' }
  await page.evaluate((state) => localStorage.setItem('boathouse.workbench', JSON.stringify(state)), {
    v: 2,
    tabs,
    focus: { kind: 'tab', tabId: 'new:tab-1' },
    layout: { dir: 'row', ratio: .5, a: { src: { kind: 'tab', tabId: 'new:tab-0' } }, b: { src: { kind: 'tab', tabId: 'new:tab-1' } } },
    last: {},
  })
  await page.reload()

  const strip = page.locator('.wb-strip')
  const active = strip.locator('.wb-tab.on')
  const inactive = strip.locator('.wb-tab:not(.on)').first()
  const beforeActive = strip.locator('.wb-tab:has(+ .wb-tab.on)')
  await expect(strip.getByRole('tab')).toHaveCount(60)
  await expect(active).toHaveClass(/on/)
  await expect(strip.getByRole('tab', { name: /Bot .*Fixture page/ })).toHaveAttribute('title', /Bot .*Fixture page/)
  await expect(active.locator('.wb-x')).toHaveCSS('opacity', '1')
  await expect(inactive.locator('.wb-x')).toHaveCSS('opacity', '0')
  await expect.poll(() => beforeActive.locator('.wb-tab-btn').evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('0')
  await expect(active.locator('.thread-label')).toHaveCSS('mask-image', /gradient/)
  await expect.poll(() => active.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)).toMatch(/radial-gradient/)
  await expect.poll(() => active.evaluate((el) => ({
    opacity: getComputedStyle(el, '::after').opacity,
    background: getComputedStyle(el, '::after').backgroundImage,
  }))).toEqual({ opacity: '1', background: expect.stringMatching(/radial-gradient/) })

  const hoverBox = await inactive.boundingBox()
  const nextBox = await inactive.locator('xpath=following-sibling::*[1]').boundingBox()
  await inactive.hover()
  expect(await inactive.boundingBox()).toEqual(hoverBox)
  expect(await inactive.locator('xpath=following-sibling::*[1]').boundingBox()).toEqual(nextBox)

  mkdirSync(`${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'final'}`, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'final'}/${info.project.name}-many-split-bot.png` })
  await page.screenshot({ path: `${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'final'}/${info.project.name}-hover.png` })
  await expect(inactive.locator('.wb-x')).toHaveCSS('opacity', '1')
  const [tabsBox, plusBox] = await Promise.all([strip.locator('.wb-tabs').boundingBox(), strip.getByRole('button', { name: 'New tab', exact: true }).boundingBox()])
  expect(plusBox!.x - (tabsBox!.x + tabsBox!.width)).toBeLessThanOrEqual(10)
  if (info.project.name.startsWith('small')) await expect(inactive.locator('.thread-label')).toBeHidden()

  const list = strip.locator('.wb-tabs')
  await expect.poll(() => list.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  const last = strip.getByRole('tab').last()
  await last.focus()
  await expect(last).toBeFocused()
  const [listBounds, lastBounds] = await Promise.all([list.boundingBox(), last.boundingBox()])
  expect(lastBounds!.x).toBeGreaterThanOrEqual(listBounds!.x)
  expect(lastBounds!.x + lastBounds!.width).toBeLessThanOrEqual(listBounds!.x + listBounds!.width)
  const first = strip.locator('.wb-tab').first()
  await first.getByRole('tab').evaluate((el) => (el as HTMLElement).click())
  await expect(first).toHaveClass(/on/)
  const [firstBounds, firstFlare] = await Promise.all([
    first.boundingBox(),
    first.evaluate((el) => ({ width: parseFloat(getComputedStyle(el, '::before').width), left: parseFloat(getComputedStyle(el, '::before').left) })),
  ])
  expect(firstBounds!.x + firstFlare.left).toBeGreaterThanOrEqual(listBounds!.x)
  expect(firstFlare.width).toBeGreaterThan(0)

  await inactive.locator('.wb-tab-btn').evaluate((el) => el.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })))
  await expect(strip.getByRole('tab')).toHaveCount(59)
})
