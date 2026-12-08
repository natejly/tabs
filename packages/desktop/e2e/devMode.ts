import type { Page } from '@playwright/test'

/** The owner's own Browser tab is a Dev mode surface (#7abcac7e: the Bot's browser is the primary one). Turn Dev mode on once; the app is shared by the project's specs, so check first (⌘⇧T toggles). */
export async function devOn(page: Page): Promise<void> {
  await page.locator('.rail').waitFor()
  if (await page.evaluate(() => document.documentElement.hasAttribute('data-dev'))) return
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-dev'))
}
