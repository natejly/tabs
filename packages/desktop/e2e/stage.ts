import { expect, type Locator, type Page } from '@playwright/test'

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

/** The address is the omnibox: the web tab's toolbar pill, or the New tab page's field when that is what is showing. Type an address or a search, Enter. */
export async function gotoUrl(page: Page, url: string): Promise<void> {
  const ntp = page.getByTestId('newtab').getByRole('combobox') // ⌘T opens the New tab page: its field is the address
  await ntp.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {})
  const onNtp = await ntp.isVisible().catch(() => false)
  const field = onNtp ? ntp : page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox')
  const starters = page.getByTestId('newtab').getByRole('option').filter({ hasText: /^Summarize this page/ })
  // The New tab page can drop what was typed while it settles (its rows then show the empty-query starters, and Enter would run "Summarize this page"): type again until the starters are gone.
  await expect(async () => {
    await field.fill(url)
    // The New tab field has inline completion from history: Delete drops it. The toolbar's address bar has none, and it selects all on focus a frame after fill(), so Delete there would wipe what was just typed (no navigation).
    if (onNtp) { await field.press('Delete'); await expect(starters).toHaveCount(0, { timeout: 1500 }) }
  }).toPass({ timeout: 15_000 })
  await field.press('Enter')
}

/** Attach an open page to the chat from the composer's Attach menu (what "Ask" on the toolbar used to do). Brings the chat back at 900px. */
export async function attachOpenPage(page: Page, title: RegExp | string): Promise<void> {
  await showChat(page)
  await page.getByRole('button', { name: 'Attach', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Open pages' }).click()
  await page.locator('[role^="menuitem"]', { hasText: title }).first().click()
}

/** A new blank page focuses its address: leave it (Esc puts the field back as it was). */
export async function dismissAddress(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
}

/** The session card is gone from the chat (#1149): a coding session tab opens from its row in the Sessions panel. */
export async function openSessionTab(page: Page, id: string): Promise<void> {
  // A Bot-started session opens its own tab and turns the stage on by itself, so a ⌘I sent on a stale "off" reading would hide it again: re-read each round.
  const pin = page.locator('.top-rail [data-pin="sessions"]')
  await expect.poll(async () => {
    if (await pin.isVisible()) return true
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    return false
  }, { timeout: 15_000 }).toBe(true)
  await pin.click()
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).dispatchEvent('click') // a needs-you toast can sit over the row
}

export type StageLayout = 'split' | 'full' | 'hidden'
const LAYOUT_ITEM: Record<StageLayout, RegExp> = { split: /^Split/, full: /^Full/, hidden: /^Hide panel/ }

/** The rail's one layout control: its icon says which layout is on (data-layout-btn); the menu has Split, Full and Hide panel. */
export const layoutButton = (page: Page): Locator => page.locator('.top-rail .tr-layout')
export async function currentLayout(page: Page): Promise<StageLayout> {
  return (await layoutButton(page).getAttribute('data-layout-btn')) as StageLayout
}
/** Picks a layout from the menu. A narrow window has no Split item (the Stage has the window), so Split picks Full there. */
export async function setLayout(page: Page, l: StageLayout): Promise<void> {
  await layoutButton(page).click()
  let item = page.getByRole('menuitemcheckbox', { name: LAYOUT_ITEM[l] })
  if (!(await item.count()) && l === 'split') item = page.getByRole('menuitemcheckbox', { name: LAYOUT_ITEM.full })
  await item.click()
}
/** What the old ⤢ button did: full when not full, otherwise back to split. */
export async function toggleFull(page: Page): Promise<void> {
  await setLayout(page, (await currentLayout(page)) === 'full' ? 'split' : 'full')
}

/** Drag one tab chip onto the left edge of another with real mouse steps. Locator.dragTo scrolls the target into view mid-drag, and since chips keep a 128px minimum (#1181) the strip scrolls at small widths, so the pressed chip slides away and the wrong one is dragged. A drop reads "after" past a chip's midpoint, so the strip is first scrolled to put the leftmost of the two chips at its left edge (a pair wider than the strip keeps the target whole and shows a sliver of the source); the press point is the visible part of the source. */
export async function dragChip(page: Page, from: Locator, to: Locator): Promise<void> {
  const strip = page.locator('.top-rail .bs-scroll')
  const t0 = (await to.boundingBox())!, s0 = (await from.boundingBox())!
  await strip.evaluate((el, x) => { el.scrollLeft += x - el.getBoundingClientRect().x }, Math.min(t0.x, s0.x))
  const s = (await from.boundingBox())!, t = (await to.boundingBox())!, v = (await strip.boundingBox())!
  const sx0 = Math.max(s.x, v.x), sx1 = Math.min(s.x + s.width, v.x + v.width)
  await page.mouse.move((sx0 + sx1) / 2, s.y + s.height / 2); await page.mouse.down()
  await page.mouse.move((sx0 + sx1) / 2 - 10, s.y + s.height / 2, { steps: 3 })
  await page.mouse.move(t.x + 8, t.y + t.height / 2, { steps: 12 }); await page.mouse.up()
}
