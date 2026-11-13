import { expect, type Locator, type Page } from '@playwright/test'

/** Open a file from the Library page: Files, the Bot in the rail, double-click the card (single click is Quick Look). The file opens beside that Bot's chat, in the Bot panel; returns that panel. */
export async function openLibraryFile(page: Page, bot: string, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { has: page.locator('span.truncate', { hasText: new RegExp(`^${bot}$`) }) }).click() // the row's accessible name also carries the avatar's status
  await page.getByRole('main', { name: 'Files' }).locator('.lib-card', { hasText: name }).getByRole('button').first().dblclick()
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await expect(pane.getByRole('textbox', { name: 'File name' })).toHaveValue(name)
  return pane
}
