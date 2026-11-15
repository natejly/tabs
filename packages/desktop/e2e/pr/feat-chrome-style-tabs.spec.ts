import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'

const SHOTS = process.env.CHROME_TABS_SHOTS ?? '/Users/natejly/Desktop/personal-agent/cursor-runs/chrome-tabs-shots'

test('Chrome-style workbench tabs retain tab actions while compressing around the active tab', async ({ page, env }, info) => {
  const bots = await (await fetch(env.url + '/api/agents', { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; name: string }[]
  const owner = bots[0]!, bot = bots[1]!
  const tabs = Array.from({ length: 12 }, (_, i) => ({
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
  await expect(strip.getByRole('tab')).toHaveCount(12)
  await expect(active).toHaveClass(/on/)
  await expect(strip.getByRole('tab', { name: /Bot .*Fixture page/ })).toHaveAttribute('title', /Bot .*Fixture page/)
  await expect(active.locator('.wb-x')).toHaveCSS('opacity', '1')
  await expect(inactive.locator('.wb-x')).toHaveCSS('opacity', '0')
  await expect.poll(() => beforeActive.evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('0')
  await expect(active.locator('.thread-label')).toHaveCSS('mask-image', /gradient/)
  await expect.poll(() => active.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)).toMatch(/radial-gradient/)

  mkdirSync(`${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'before'}`, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'before'}/${info.project.name}-many-split-bot.png` })
  await inactive.hover()
  await page.screenshot({ path: `${SHOTS}/${process.env.CHROME_TABS_PHASE ?? 'before'}/${info.project.name}-hover.png` })
  await expect(inactive.locator('.wb-x')).toHaveCSS('opacity', '1')
  const [tabsBox, plusBox] = await Promise.all([strip.locator('.wb-tabs').boundingBox(), strip.getByRole('button', { name: 'New tab', exact: true }).boundingBox()])
  expect(plusBox!.x - (tabsBox!.x + tabsBox!.width)).toBeLessThanOrEqual(10)
  if (info.project.name.startsWith('small')) await expect(inactive.locator('.thread-label')).toBeHidden()

  await inactive.click({ button: 'middle' })
  await expect(strip.getByRole('tab')).toHaveCount(11)
})
