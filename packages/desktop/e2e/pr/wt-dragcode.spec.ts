import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'

// Only title-bar strips may drag the window; whitespace in pages, settings and chat must not.
const ALLOWED = ['chat-head', 'main-drag', 'fullview-bar', 'rail-drag', 'ov-head', 'quick']
async function strayDrag(page: Page): Promise<string[]> {
  return page.evaluate((allowed) => [...document.querySelectorAll('*')].flatMap((el) => {
    const r = getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region')
    if (r !== 'drag') return []
    return allowed.some((c) => el.classList.contains(c)) ? [] : [`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`]
  }), ALLOWED)
}

test('only the top bars are window drag regions', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  expect(await strayDrag(page), 'chat').toEqual([])
  expect(await page.locator('.main-drag').first().evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region') || getComputedStyle(e).getPropertyValue('app-region')), 'title bar still drags').toBe('drag')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav')).toBeVisible()
  expect(await strayDrag(page), 'settings').toEqual([])
  for (const tab of ['Routines', 'Activity']) {
    const t = page.locator('.set-nav').getByRole('tab', { name: tab, exact: true })
    if (await t.count()) { await t.click(); expect(await strayDrag(page), tab).toEqual([]) }
  }
})

test('coding sessions open in the terminal view by default', async ({ page }) => {
  const v = await page.evaluate(async () => { localStorage.removeItem('boathouse.codingView'); return null })
  expect(v).toBeNull()
  const { pickView } = await import('../../src/renderer/src/plugins/coding/view')
  expect(pickView(null, null)).toBe('terminal')
})
