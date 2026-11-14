import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

async function openContext(page: Page) {
  await page.evaluate(() => (window as any).desktop.setDevMode(true)) // Context tab is Dev mode only
  await page.locator('.rail-bot').first().click()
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
