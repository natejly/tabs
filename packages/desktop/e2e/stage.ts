import type { Locator, Page } from '@playwright/test'

/** The Stage is the ⌘I panel: segments Browser · Computer · Details · Context. Shows the Stage if hidden, switches to the segment, returns its `.stage-panel` region. */
export async function openStagePanel(page: Page, name: 'Details' | 'Computer' | 'Context' = 'Details'): Promise<Locator> {
  const panel = page.locator('.stage-seg-body').getByRole('region', { name, exact: true })
  if (await panel.isVisible().catch(() => false)) return panel
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.stage-seg').getByRole('button', { name, exact: true }).click()
  await panel.waitFor()
  return panel
}

/** The visible Bot panel's body (replaces the old right pane): count 0 when the Stage is on Browser or hidden. */
export const PANE = '.stage-seg-body .stage-panel'

/** The segments after Browser (Computer for Bots with a computer, Details, Context in Dev mode). Opens the Stage if needed. */
export async function panelNames(page: Page): Promise<string[]> {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  const names = (await page.locator('.stage-seg button').allInnerTexts()).map((t) => t.trim()).filter((t) => t !== 'Browser')
  return names
}
