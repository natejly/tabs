import type { Locator, Page } from '@playwright/test'

/** A Bot's panels: Details, Computer and Library are pinned icon tabs in the top rail; Context opens as an ordinary tab from the context ring (Dev mode). The shown panel item: */
export const PANEL = '.stage-item[data-kind="pane"]:not(.kept)'

/** Shows the Stage if hidden and the panel `name`: a pinned panel from its icon, Context from the context ring. Returns its `.stage-panel` region. */
export async function openStagePanel(page: Page, name: 'Details' | 'Computer' | 'Library' | 'Context' = 'Details'): Promise<Locator> {
  const panel = page.locator(PANEL).getByRole('region', { name, exact: true })
  if (await panel.isVisible().catch(() => false)) return panel
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  if (name === 'Context') { await showChat(page); await page.getByRole('button', { name: /^Context \d+% full/ }).click() } // the ring is in the composer: at 900px the chat has to be the view
  else await page.locator(`.top-rail [data-pin="${name.toLowerCase()}"]`).click()
  await panel.waitFor()
  return panel
}

/** The visible Bot panel's body (replaces the old right pane): count 0 when no panel tab is in front. */
export const PANE = `${PANEL} .stage-panel`

/** The panels offered, in the old segment order: Computer (when the Bot has a box or sessions), Details, Library, Context (Dev mode). Reads the pinned tabs. */
export async function panelNames(page: Page): Promise<string[]> {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  const rail = page.locator('.top-rail')
  await rail.locator('[data-pin="details"]').waitFor()
  // Computer joins once the Bot's /box answers: read until two reads agree.
  const read = async () => (await rail.locator('[data-pin]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? '')))
  let names = await read()
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(300); const next = await read(); if (next.join() === names.join() && i > 0) break; names = next }
  const dev = await page.evaluate(() => document.documentElement.hasAttribute('data-dev'))
  const all = [...names, ...(dev ? ['Context'] : [])]
  return ['Computer', 'Details', 'Library', 'Context'].filter((n) => all.includes(n))
}

/** At 900px the chat and the Stage take turns: the Bot pill brings the chat back when the Stage has the window (a no-op at larger sizes). */
export async function showChat(page: Page): Promise<void> {
  if ((await page.locator('.chat-stage[data-narrow]').count()) === 0) return
  // The Bot pill is the way back to the chat while the Stage has the window (there is no Chat tab).
  if (await page.locator('.cs-chat').isHidden()) await page.locator('.top-rail .chat-id').click()
}

/** The address is the Open box: open it from the page's toolbar (unless it is already up), type an address or a search, Enter. */
export async function gotoUrl(page: Page, url: string): Promise<void> {
  const box = page.getByRole('dialog', { name: 'Open' })
  const ntp = page.getByTestId('newtab').getByRole('combobox') // ⌘T opens the New tab page: its field is the address
  await box.or(ntp).waitFor({ state: 'visible', timeout: 1500 }).catch(() => {}) // a blank page opens the box a beat after it mounts
  if (!(await box.isVisible().catch(() => false)) && !(await ntp.isVisible().catch(() => false))) await page.locator('.bs-field .bs-addr').last().click()
  const field = (await ntp.isVisible().catch(() => false)) ? ntp : box.getByRole('combobox')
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
