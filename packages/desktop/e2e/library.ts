import { expect, type Locator, type Page } from '@playwright/test'

/** Open a file from the Library page: Files, the Bot in the rail, double-click the card (single click is Quick Look). The file opens as a workbench tab pane (a group named "<Bot> file", since the viewer left the Bot panel); returns that pane. */
export async function openLibraryFile(page: Page, bot: string, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { has: page.locator('span.truncate', { hasText: new RegExp(`^${bot}$`) }) }).click() // the row's accessible name also carries the avatar's status
  await page.getByRole('main', { name: 'Library' }).locator('.lib-card', { hasText: name }).getByRole('button').first().dblclick()
  const pane = page.getByRole('group', { name: new RegExp(`^${bot} (file|tile)$`) }).filter({ has: page.locator(`input[aria-label="File name"][title="${name}"]`) }) // earlier tabs' panes stay mounted: pick this file's
  await expect(pane.getByRole('textbox', { name: 'File name' })).toHaveValue(name)
  return pane
}

/** The same, then Expand: the viewer fills the window (the `.fullview` overlay, one Esc leaves it); returns the overlay. */
export async function openLibraryFileFull(page: Page, bot: string, name: string): Promise<Locator> {
  const pane = await openLibraryFile(page, bot, name)
  await pane.getByRole('button', { name: 'Expand', exact: true }).click()
  const full = page.locator('.fullview')
  await full.waitFor()
  return full
}
