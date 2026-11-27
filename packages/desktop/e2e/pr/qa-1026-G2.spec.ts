import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'
import { openLibraryFileFull } from '../library'
import { openStagePanel, panelNames } from '../stage'

const ALLOWED = ['main-drag', 'fullview-bar', 'rail-drag', 'ov-head', 'quick', 'chat-head', 'chat-bar', 'chat-id', 'stage-bar', 'top-rail', 'tr-chat', 'tr-stage', 'tr-right', 'spacer'] // chat-bar is the Bot title bar: opaque, drags the window, its controls are no-drag
const region = (el: Element) => getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region')
async function strayDrag(page: Page): Promise<string[]> {
  return page.evaluate((allowed) => [...document.querySelectorAll('*')].flatMap((el) => {
    const r = getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region')
    if (r !== 'drag') return []
    return allowed.some((c) => el.classList.contains(c)) || el.closest('.window-row') ? [] : [`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`]
  }), ALLOWED)
}
const api = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json() as Promise<any>
}

test('#258 title-bar strip drags on every main view; no stray drag regions', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await expect(page.locator('.main-drag').first()).toBeAttached()
  expect(await page.locator('.main-drag').first().evaluate(region)).toBe('drag')
  expect(await strayDrag(page)).toEqual([])
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav')).toBeVisible()
  expect(await page.locator('.main-drag').first().evaluate(region), 'settings strip').toBe('drag')
  expect(await strayDrag(page)).toEqual([])
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  expect(await page.locator('.main-drag').first().evaluate(region), 'files strip').toBe('drag')
  expect(await strayDrag(page)).toEqual([])
})

test('#258 buttons inside the top strip stay clickable (no-drag)', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const bad = await page.evaluate(() => {
    const out: string[] = []
    for (const b of document.querySelectorAll('main button, .main button, .main-col button')) {
      const r = b.getBoundingClientRect()
      if (r.top < 48 && r.width > 0 && r.left > 80) {
        const v = getComputedStyle(b).getPropertyValue('-webkit-app-region') || getComputedStyle(b).getPropertyValue('app-region')
        if (v === 'drag') out.push(b.getAttribute('aria-label') || b.textContent || '?')
      }
    }
    return out
  })
  expect(bad).toEqual([])
})

test('#217 fullscreen: the tab × closes the viewer, Esc leaves full screen', async ({ page }) => {
  const fv = await openLibraryFileFull(page, 'Bot 01', 'notes.md')
  await expect(fv.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0) // a tab's viewer has no Close; the tab has the ×
  await page.locator('.top-rail .bs-tab.on .bs-x').click()
  await expect(page.locator('.stage-item:not(.kept) .viewer-head')).toHaveCount(0)
  await openLibraryFileFull(page, 'Bot 01', 'notes.md')
  await page.keyboard.press('Escape')
  await expect(page.locator('.chat-stage[data-full]')).toHaveCount(0)
  await expect(page.locator('.stage-item:not(.kept) .viewer-head')).toBeVisible()
})

test('#160 hidden bot: Hidden (N) section, click unhides', async ({ page, env }) => {
  const call = api(env)
  const list = await call('GET', '/api/agents')
  const victim = list.find((a: any) => a.name === 'Bot 10')
  const pr = await call('PATCH', `/api/agents/${victim.id}`, { hidden: true })
  expect(pr.hidden, JSON.stringify(pr).slice(0, 200)).toBe(true)
  await page.reload() // do not depend on the live update landing in time on a loaded machine
  await page.locator('.rail').waitFor()
  const head = page.locator('button.rail-sec-head, .rail-bench').first()
  await expect(head).toBeVisible({ timeout: 10_000 })
  await head.click()
  const row = page.locator('[aria-label*="Bot 10"], [data-agent-name="Bot 10"], .rail-bot:has-text("Bot 10")').first()
  await expect(row).toBeVisible()
  await row.click()
  await expect.poll(async () => (await call('GET', '/api/agents')).find((a: any) => a.id === victim.id).hidden).toBeFalsy()
})

test('#187 Context tab renders bar + TOC for a bot', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // Context tab is Dev mode only; the key updates the app's own dev state (setDevMode over IPC alone leaves the pane tabs unchanged)
  await expect(page.getByText('Dev mode on')).toBeVisible()
  const firstBot = page.locator('.rail-bot').first()
  const botName = await firstBot.getAttribute('aria-label')
  await firstBot.click()
  if (botName) await expect(page.getByRole('region', { name: `Chat with ${botName}` })).toBeVisible() // the click swaps the open Main chat (#828): ⌘I before that lands on the old one
  expect(await panelNames(page)).toContain('Context') // the switcher's Panels group, inside the Stage bar
  await openStagePanel(page, 'Context')
  await expect(page.locator('.cm-bar').or(page.locator('.skeleton')).first()).toBeVisible({ timeout: 10_000 })
})

test('#246/#284 Models settings page is visible without Dev mode (Bots & Models was split into Models, Bots and Usage) @quarantine', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav')).toBeVisible()
  await expect(page.locator('.set-nav [role=tab]').filter({ hasText: /^Models$/ })).toHaveCount(1) // #284 took Models off Dev mode
})
