import type { Page } from '@playwright/test'

/** The "Waiting for you" list. The rail foot has no bell any more (LG-RAIL); in the browser harness the door is the palette (⌘K, then "Waiting for you"), as the Window menu is native. */
export async function openWaiting(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.palette input')
  await input.fill('>Waiting for you')
  await page.getByRole('option', { name: /^Waiting for you/ }).first().click()
  await page.getByRole('dialog', { name: 'Waiting for you' }).waitFor()
}
