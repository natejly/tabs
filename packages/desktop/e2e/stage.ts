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
  // Computer joins once the Bot's /box answers: read until two reads agree.
  const read = async () => (await page.locator('.stage-seg button').allInnerTexts()).map((t) => t.trim()).filter((t) => t !== 'Browser')
  let names = await read()
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(300); const next = await read(); if (next.join() === names.join() && i > 0) break; names = next }
  return names
}

/** At 900px the chat and the Stage take turns: bring the chat back when the Stage has the window (a no-op at larger sizes). */
export async function showChat(page: Page): Promise<void> {
  const back = page.getByRole('button', { name: 'Back to chat' })
  if (await back.isVisible().catch(() => false)) await back.click()
}

/** The address is the Open box: open it from the page's toolbar (unless it is already up), type an address or a search, Enter. */
export async function gotoUrl(page: Page, url: string): Promise<void> {
  const box = page.getByRole('dialog', { name: 'Open' })
  await box.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {}) // a blank page opens the box a beat after it mounts
  if (!(await box.isVisible().catch(() => false))) await page.locator('.web-addr-show').last().click()
  const field = box.getByRole('combobox')
  await field.fill(url)
  await field.press('Delete') // drop the inline completion history offers (an earlier page of the same site)
  await field.press('Enter')
}

/** Attach an open page to the chat from the composer's Attach menu (what "Ask" on the toolbar used to do). Brings the chat back at 900px. */
export async function attachOpenPage(page: Page, title: RegExp | string): Promise<void> {
  await showChat(page)
  await page.getByRole('button', { name: 'Attach', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Open pages' }).click()
  await page.locator('[role^="menuitem"]', { hasText: title }).first().click()
}

/** A new blank page opens the Open box on its address a beat after it mounts: wait for it, then close it. */
export async function dismissAddress(page: Page): Promise<void> {
  const box = page.getByRole('dialog', { name: 'Open' })
  await box.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
}
