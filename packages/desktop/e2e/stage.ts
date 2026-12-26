import { expect, type Locator, type Page } from '@playwright/test'
import { shownChat } from './shownChat'



/** A Bot's panels are all ordinary tabs (nothing is pinned): Details opens from the Bot pill's name, Library and Computer from the New tab; Context opens as an ordinary tab from the context ring (Dev mode). The shown panel item: */
export const PANEL = '.stage-item[data-kind="pane"]:not(.kept)'

/** Shows the Stage if hidden and the panel `name`: Details from ⌘⇧I, Library and Computer from the New tab, Context from the context ring. Returns its `.stage-panel` region. */
export async function openStagePanel(page: Page, name: 'Details' | 'Computer' | 'Library' | 'Context' = 'Details'): Promise<Locator> {
  const panel = page.locator(PANEL).getByRole('region', { name, exact: true })
  if (await panel.isVisible().catch(() => false)) return panel
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  if (name === 'Context') { await showChat(page); await page.getByRole('button', { name: /^Context \d+% full/ }).click() } // the ring is in the composer: at 900px the chat has to be the view
  else if (name === 'Details') await page.keyboard.press('ControlOrMeta+Shift+i') // ⌘⇧I (the pill's name opens the chat in Full and a narrow window)
  else if (name === 'Library') { await openNewTab(page); await page.getByTestId('ntp-more-library').click() } // Show library: the New tab becomes the Library tab
  else { await showChat(page); const c = shownChat(page).box; await c.fill('/screen'); await c.press('Enter') } // the New tab's "<Bot>'s computer" row opens the computer tab; the Computer panel is the /screen command
  await panel.waitFor()
  if (name === 'Details') await openFolds(panel)
  return panel
}

/** Bot settings, Computer and logins and Past threads start folded in Details; specs look inside them, so they are opened here. */
export async function openFolds(panel: Locator): Promise<void> {
  const shut = panel.locator('.bd-fold-head[aria-expanded="false"]')
  for (let n = await shut.count(); n > 0; n--) await shut.first().click()
}

/** ⌘T: the New tab (the rail has no + button), with its page showing. */
export async function openNewTab(page: Page): Promise<void> {
  const nt = page.getByTestId('newtab')
  // A page that holds focus takes ⌘T (blur the <webview> first), and a page that has just loaded can pull focus back right after the blur: press again until the New tab shows (a second ⌘T only refronts the one New tab).
  await expect(async () => {
    if (!(await nt.isVisible())) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('ControlOrMeta+t') }
    await expect(nt).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
}

/** Start coding session on the New tab: it becomes the Sessions panel (the start composer, then the list). Returns its `.stage-panel`. */
export async function openSessions(page: Page): Promise<Locator> {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await page.getByTestId('ntp-start-coding').click()
  const panel = page.locator(PANE)
  await panel.first().waitFor()
  return panel
}

/** The visible Bot panel's body (replaces the old right pane): count 0 when no panel tab is in front. */
export const PANE = `${PANEL} .stage-panel`

/** The panels on offer: Details (the Bot pill), Library and Computer (the New tab; Computer only when the Bot has a box or sessions), Context (Dev mode). Nothing is pinned any more. */
export async function panelNames(page: Page): Promise<string[]> {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  const read = async () => page.getByTestId('newtab').getByRole('option', { name: /'s computer\b/ }).count()
  let n = await read()
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(300); const next = await read(); if (next === n && i > 0) break; n = next } // Computer joins once the Bot's /box answers
  const dev = await page.evaluate(() => document.documentElement.hasAttribute('data-dev'))
  return ['Computer', 'Details', 'Library', 'Context'].filter((x) => x === 'Details' || x === 'Library' || (x === 'Computer' && n > 0) || (x === 'Context' && dev))
}

/** At 900px the chat and the Stage take turns: the Bot pill brings the chat back when the Stage has the window (a no-op at larger sizes). */
export async function showChat(page: Page): Promise<void> {
  if ((await page.locator('.chat-stage[data-narrow]').count()) === 0) return
  // The Bot pill's name is the way back to the chat while the Stage has the window.
  if (await page.locator('.cs-chat').isHidden()) await page.locator('.top-rail [data-testid="chat-identity"]').click()
}

/** The address is the omnibox: the web tab's toolbar pill, or the New tab page's field when that is what is showing. Type an address or a search, Enter. */
export async function gotoUrl(page: Page, url: string): Promise<void> {
  const ntp = page.getByTestId('newtab').getByRole('combobox') // ⌘T opens the New tab page: its field is the address
  await ntp.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {})
  const onNtp = await ntp.isVisible().catch(() => false)
  const field = onNtp ? ntp : page.locator('.stage-item[data-kind="web"]:not(.kept)').getByTestId('omnibox').getByRole('textbox')
  // The New tab page can drop what was typed while it settles: type again until the field holds the address.
  await expect(async () => {
    await field.fill(url)
    // The New tab field has inline completion from history: Delete drops it. The toolbar's address bar has none, and it selects all on focus a frame after fill(), so Delete there would wipe what was just typed (no navigation).
    if (onNtp) { await field.press('Delete'); await expect(field).toHaveValue(url, { timeout: 1500 }) }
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
  // A Bot-started session opens its own tab and turns the stage on by itself; the Sessions panel is reached from the New tab's Start coding session.
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).dispatchEvent('click') // a needs-you toast can sit over the row
}

export type StageLayout = 'split' | 'full' | 'hidden'

/** The rail shows a button for each layout you are NOT in (data-layout-btn is the layout it switches to); the rail itself says which one is on. */
export const layoutButton = (page: Page, l: StageLayout): Locator => page.locator(`.top-rail .tr-layout[data-layout-btn="${l}"]`)
export async function currentLayout(page: Page): Promise<StageLayout> {
  return (await page.locator('.top-rail').getAttribute('data-layout')) as StageLayout
}
/** Clicks the button for a layout (no-op when already there). A narrow window has no Split button (the Stage has the window), so Split clicks Full there. */
export async function setLayout(page: Page, l: StageLayout): Promise<void> {
  if ((await currentLayout(page)) === l) return
  let b = layoutButton(page, l)
  if (!(await b.count()) && l === 'split') b = layoutButton(page, 'full')
  if (!(await b.count())) return // narrow and already in Full
  await b.click()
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

/** The Bot chip's menu with Ask and Hand off: the web toolbar's chip in Split and Chat only, the top rail's chip (right-click) in Full, where the toolbar's is hidden. */
export async function openBotChipMenu(page: Page): Promise<void> {
  const tb = page.locator('.wtb .wtb-agent')
  if (await tb.isVisible()) await tb.click()
  else await page.locator('.top-rail .tr-bot').getByTestId('chat-identity').click({ button: 'right' })
}
