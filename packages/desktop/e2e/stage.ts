import type { Locator, Page } from '@playwright/test'

/** A Bot's panel on the Stage (Details, Library, Computer, Context, Meetings, Subagents): opens it from the chat's details button (Details) or the switcher's Panels group, returns the visible `.stage-panel` region. */
export async function openStagePanel(page: Page, name: 'Details' | 'Computer' | 'Context' | 'Library' | 'Meetings' | 'Subagents' = 'Details'): Promise<Locator> {
  const panel = page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('region', { name, exact: true })
  if (await panel.isVisible().catch(() => false)) return panel
  if (name === 'Details') {
    // The floating Open button covers the details toggle while the Stage is hidden (app bug), so use the shortcut.
    if (!(await page.getByRole('button', { name: 'Hide details' }).isVisible().catch(() => false))) await page.keyboard.press('ControlOrMeta+i')
  } else {
    if (!(await page.locator('.sw-btn').first().isVisible().catch(() => false))) await openStagePanel(page, 'Details') // the switcher only exists once something is open
    await page.locator('.sw-btn').first().click()
    await page.getByRole('group', { name: 'Panels' }).getByRole('menuitem', { name, exact: true }).click()
  }
  await panel.waitFor()
  return panel
}

/** The visible Bot panel's body (replaces the old right pane): count 0 when no panel is open on the Stage. */
export const PANE = '.stage-item[data-kind="pane"]:not(.kept) .stage-panel'

/** The names in the switcher's Panels group (Details, Computer for Bots, Context in Dev mode); the menu is closed again. */
export async function panelNames(page: Page): Promise<string[]> {
  if (!(await page.locator('.sw-btn').first().isVisible().catch(() => false))) await openStagePanel(page, 'Details') // the switcher only exists once something is open on the Stage
  await page.locator('.sw-btn').first().click()
  const names = (await page.getByRole('group', { name: 'Panels' }).getByRole('menuitem').allInnerTexts()).map((t) => t.trim())
  await page.keyboard.press('Escape')
  return names
}
