import { expect, type Locator, type Page } from '@playwright/test'
import { currentLayout, setLayout } from './stage'
import { SHOWN_CHAT } from './shownChat'



/** Open a Bot's Library tab: pick the Bot, then any Library entry (the sidebar's) lands on its tab. */
export async function openLibraryTab(page: Page, bot: string): Promise<Locator> {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(bot)
  // The Bot's own row, not the first hit: a chat line that mentions the name (left by another spec) can outrank it.
  const esc = bot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const row = page.locator('.palette').getByRole('option').filter({ hasText: new RegExp(`^[\\sz]*${esc}(?![0-9])`) }).filter({ hasNotText: /Main chat|^Ask / }).first()
  if (await row.waitFor({ timeout: 15_000 }).then(() => true, () => false)) await row.click()
  else await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer:visible textarea`)).toBeAttached() // a small window shows the Stage over the chat
  // The palette's scrim fades out after the pick and would catch the click below: wait until no overlay is left (an overlay that stays is closed with Escape).
  const scrim = page.locator('.ui-scrim')
  if (!(await expect(scrim).toHaveCount(0, { timeout: 4000 }).then(() => true, () => false))) { await page.keyboard.press('Escape'); await expect(scrim).toHaveCount(0) }
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const pane = page.getByRole('region', { name: 'Library files' })
  await expect(pane).toBeVisible()
  await expect(pane.getByLabel(`Choose files to add to ${bot}'s library`, { exact: true })).toBeAttached() // this Bot's grid, not the previous Bot's tab still on screen
  return pane
}

/** Open a file from the Bot's Library tab (double-click its card). The file opens as a workbench tab pane (a group named "<Bot> file", since the viewer left the Bot panel); returns that pane. */
export async function openLibraryFile(page: Page, bot: string, name: string): Promise<Locator> {
  const files = await openLibraryTab(page, bot)
  await files.locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).getByRole('button').first().dblclick() // single click is Quick Look; the exact name: a substring match also opens okapi-notes.md for notes.md
  // A viewer in a Stage tab has no name in its header (the tab has it); earlier tabs' panes stay mounted but parked (.kept): pick the live one.
  const pane = page.getByRole('group', { name: new RegExp(`^${bot} (file|tile)$`) }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last()
  await expect(pane.locator('.viewer-head')).toBeVisible()
  return pane
}

/** The same, then the top bar's full screen: the Stage fills the window (there is no Expand in a tab's viewer); returns the pane. Narrow windows are full already. */
export async function openLibraryFileFull(page: Page, bot: string, name: string): Promise<Locator> {
  const pane = await openLibraryFile(page, bot, name)
  if ((await page.locator('.top-rail').count()) && (await currentLayout(page)) !== 'full') await setLayout(page, 'full')
  return pane
}
