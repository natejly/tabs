import { expect, type Locator, type Page } from '@playwright/test'
import { currentLayout, layoutButton, setLayout } from './stage'

/** Open a file from the Library page: Files, the Bot in the rail, double-click the card (single click is Quick Look). The file opens as a workbench tab pane (a group named "<Bot> file", since the viewer left the Bot panel); returns that pane. */
export async function openLibraryFile(page: Page, bot: string, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('navigation', { name: 'Library' }).locator('.lib-row', { has: page.locator('span.truncate', { hasText: new RegExp(`^${bot}$`) }) }).click() // the row's accessible name also carries the avatar's status
  // the exact name: a substring match also opens okapi-notes.md for notes.md
  await page.getByRole('main', { name: 'Library' }).locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).getByRole('button').first().dblclick()
  // A viewer in a Stage tab has no name in its header (the tab has it); earlier tabs' panes stay mounted but parked (.kept): pick the live one.
  const pane = page.getByRole('group', { name: new RegExp(`^${bot} (file|tile)$`) }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last()
  await expect(pane.locator('.viewer-head')).toBeVisible()
  return pane
}

/** The same, then the top bar's full screen: the Stage fills the window (there is no Expand in a tab's viewer); returns the pane. Narrow windows are full already. */
export async function openLibraryFileFull(page: Page, bot: string, name: string): Promise<Locator> {
  const pane = await openLibraryFile(page, bot, name)
  if ((await layoutButton(page).count()) && (await currentLayout(page)) !== 'full') await setLayout(page, 'full')
  return pane
}
