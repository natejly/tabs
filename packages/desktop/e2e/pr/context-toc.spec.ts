import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

async function openContext(page: Page) {
  await page.keyboard.press('ControlOrMeta+Shift+t') // Context tab is Dev mode only; the key updates the app's own dev state (setDevMode over IPC alone leaves the pane tabs unchanged)
  await expect(page.getByText('Dev mode on')).toBeVisible()
  const firstBot = page.locator('.rail-bot').first()
  const botName = await firstBot.getAttribute('aria-label')
  await firstBot.click()
  if (botName) await expect(page.getByRole('region', { name: `Chat with ${botName}` })).toBeVisible() // the click swaps the open Main chat (#828): ⌘I before that lands on the old one
  await page.keyboard.press('ControlOrMeta+i')
  await page.getByRole('tab', { name: 'Context', exact: true }).click()
}

test('context tab: shows stacked bar and TOC table, not blank', async ({ page }) => {
  await openContext(page)
  await expect(page.locator('.cm-bar').first()).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.ctx-toc')).toBeVisible()
  await expect(page.locator('.ctx-toc tr').first()).toBeVisible()
})

test('context tab: TOC row click switches active tab', async ({ page }) => {
  await openContext(page)
  const rows = page.locator('.ctx-toc tr')
  await expect(rows.first()).toBeVisible({ timeout: 10_000 })
  const second = rows.nth(1)
  await second.click()
  await expect(second).toHaveClass(/active/)
  await expect(rows.first()).not.toHaveClass(/active/) // chat row starts active
})
