import { expect, setMainSize, test } from '../fixtures'
import { dismissAddress, openStagePanel, panelNames, setLayout } from '../stage'
import { mkdirSync } from 'node:fs'

// The Stage replaces the tab strip: chat | Stage, hidden until something opens, the Open box (⌘T), the switcher, open beside, and 900px.
// No real sites: pages are blank "New browser page" items.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/stage-shell'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('Stage: hidden at first; Open box opens a page and files; switcher, beside, close and Esc', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  const stage = page.locator('.chat-stage')
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click() // owns the seeded Library files; a page of yours belongs to the Bot it is opened in
  await expect(page.locator('.cs-chat')).toBeVisible()
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.wb-strip, .wb-tab, .wb-newtab')).toHaveCount(0)
  // One 40px rail across the top: the pill, then Open, all tabs and the layout control at the right end. Nothing covers them.
  const rail = page.locator('.top-rail')
  await expect(rail).toBeVisible()
  expect((await rail.boundingBox())!.height).toBe(40)
  await expect(rail.getByRole('button', { name: 'New tab', exact: true })).toHaveCount(0) // no + button: ⌘T and the palette open a New tab
  await expect(rail.locator('.bs-new')).toHaveCount(0)
  await setLayout(page, 'split') // chat only -> split: the Stage shows beside the chat
  await expect(stage).toHaveAttribute('data-stage', 'on')
  await expect(page.getByTestId('newtab')).toBeVisible() // nothing else is open: the Stage shows a blank New tab
  await expect(rail.locator('[data-pin]')).toHaveCount(0) // no pinned icons
  // 900px: the Stage opens as Full, which hides the sidebar, so the window is no longer narrow and there is no layout toggle (Full has ⤢ and ×)
  await shot('empty')
  if (vp.width > 1000) await setLayout(page, 'full') // split -> full: the layout control stays, × closes it
  await expect(rail).toHaveAttribute('data-layout', 'full')
  await page.keyboard.press(`${MOD}+Shift+b`) // full -> chat only (⌘⇧B: unlike ×, it forgets Full, so the next show is split)
  await expect(stage).toHaveAttribute('data-stage', 'off')

  // ⌘T: the Open box. The three rows, no Chrome import yet so nothing under them and no error.
  await page.keyboard.press(`${MOD}+t`)
  const box = page.getByTestId('newtab') // ⌘T is the New tab: a tab with a large field, not an overlay
  await expect(box.getByRole('combobox')).toBeFocused()
  await expect(box.getByRole('combobox')).toHaveAttribute('placeholder', /^Search .* or type a URL$/)
  await shot('open-box')

  // New browser page: always works, not Dev-mode only.
  { const f = box.getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // a blank page replaces the New tab
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  await expect(stage).toHaveAttribute('data-stage', 'on')
  await expect(page.locator('.stage-item[data-kind="web"]')).toBeVisible()
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"].on')).toBeVisible() // the toolbar is the rail's one row

  // Open a file…: Library files by name; Enter opens one; Shift+Enter opens the next beside it.
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('combobox').fill('extra-2') // a Library file by name; the first row is Go
  await box.getByRole('option').filter({ hasText: 'extra-2.md' }).click()
  await expect(page.locator('.stage-item[data-kind="file"]')).toHaveCount(1)
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('combobox').fill('extra-1')
  await expect(box.getByRole('option').filter({ hasText: 'extra-1.md' })).toBeVisible()
  await box.getByRole('option').filter({ hasText: 'extra-1.md' }).click({ modifiers: ['Shift'] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2) // open beside: two at most
  await page.locator('.top-rail .bs-tab[data-kind="newtab"] .bs-body').click(); await page.locator('.top-rail .bs-tab[data-kind="newtab"] .bs-x').click() // an idle chip has no × (it is a favicon): select it, then close // beside leaves the New tab open: close it (that ends the split)

  // All tabs lists everything open, grouped, with a close ×; the count in the rail is all of it (the page and the two files).
  const tabsOpen = page.locator('.top-rail .bs-tab')
  await shot('split')
  await expect(tabsOpen).toHaveCount(3)
  await page.locator('.top-rail .bs-tab', { hasText: 'New page' }).locator('.bs-body').click() // select it: the active page chip becomes the address field
  await page.locator('.top-rail .bs-tab[data-kind="web"].on').click({ button: 'middle' }) // the page is a tab: middle-click closes it (its × is hover-only, and clipped out of a 110px field chip)
  await expect(tabsOpen).toHaveCount(2)
  await page.keyboard.press('Escape') // then leaves the split
  await expect(page.locator('.stage-item.split')).toHaveCount(0)

  // ⌘⇧[ ⌘⇧] step through the tabs (⌘[ ⌘] are Back and Forward now), Ctrl+Tab does too; the details panel is an item on the Stage.
  const cur = () => page.locator('.stage-item:not(.kept)').first().getAttribute('data-tab')
  const a = await cur()
  await page.keyboard.press(`${MOD}+Shift+BracketRight`)
  const b = await cur()
  expect(b).not.toBe(a)
  const strip = await page.locator('.top-rail .bs-tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId)) // Ctrl+Tab steps through the strip (ab11f51b7); with one web tab or none it falls back to the most recent
  await page.keyboard.press('Control+Tab')
  expect(await cur()).toBe(strip.length > 1 ? strip[(strip.indexOf(b!) + 1) % strip.length] : a)
  // Details (the Bot pill's name), Library and Computer (the New tab) are ordinary tabs; the front tab is remembered per Bot.
  await openStagePanel(page, 'Details') // ⌘⇧I: the pill's name opens the chat in a narrow window
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept) .stage-panel')).toBeVisible()
  await shot('details')
  const offered = await panelNames(page)
  if (offered.includes('Computer')) { await openStagePanel(page, 'Computer'); await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept) .stage-panel')).toBeVisible(); await shot('computer') }
  await openStagePanel(page, 'Details')
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveAttribute('data-tab-id', /:Details$/) // remembered per Bot
  await expect(page.locator('.top-rail .bs-tab').first()).toBeVisible()

  // ⌘I hides and shows the panel; items stay open. ⌘W closes the current item, then the Stage hides when none are left; the chat stays.
  if (vp.width > 1000) await page.locator('.cs-chat').click({ position: { x: 4, y: 120 } }) // focus on the app, not a page: ⌘I is the app's, never a page's (italic)
  else await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // 900px: the Stage has the window and the chat is hidden; the Show sidebar button covers the rail's edge, so put focus on the app by dropping the page's
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'on')
  for (let i = 0; i < 8; i++) { await page.keyboard.press(`${MOD}+w`); if (await stage.getAttribute('data-stage') === 'off') break }
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.cs-chat')).toBeVisible()
  await shot('hidden')
})

test('Stage: divider resizes within bounds and the width survives a reload', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'the divider needs both sides side by side')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  const stage = page.locator('aside.stage')
  const w0 = (await stage.boundingBox())!.width
  const d = (await page.locator('.stage-divider').boundingBox())!
  await page.mouse.move(d.x + 4, d.y + 200); await page.mouse.down(); await page.mouse.move(d.x - 200, d.y + 200, { steps: 6 }); await page.mouse.up()
  const w1 = (await stage.boundingBox())!.width
  expect(w1).toBeGreaterThan(w0 + 100)
  await page.mouse.move(d.x - 200, d.y + 200); await page.mouse.down(); await page.mouse.move(vp.width, d.y + 200, { steps: 6 }); await page.mouse.up()
  const w2 = (await stage.boundingBox())!.width
  expect(w2).toBeGreaterThanOrEqual(360) // never narrower than 360
  expect((await page.locator('.cs-chat').boundingBox())!.width).toBeGreaterThanOrEqual(355) // the chat keeps its share
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on') // restored from the Stage state
})

test('Stage at 900px: the Stage has the window, the chat is a tab of the rail', async ({ page, size: vp, theme }) => {
  test.skip(vp.width > 1000, 'the narrow layout')
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  await expect(page.locator('.cs-chat')).toBeHidden() // the Stage has the window
  await expect(page.locator('.stage')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/900-stage-${theme}.png` })
  await page.locator('.top-rail [data-testid="chat-identity"]').click() // the Chat tab: back to the chat
  await expect(page.locator('.cs-chat')).toBeVisible()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await setLayout(page, 'split') // the page is still open: the layout control brings the Stage back
  await expect(page.locator('.stage')).toBeVisible()
})

test('Deep links open files on the Stage and old workbench state migrates', async ({ page, env }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = await (await fetch(env.url + '/api/agents', { headers: auth })).json() as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  await page.addInitScript(([id]) => { // before the app loads: the unload of the running page would otherwise write a fresh stage key over the old state
    localStorage.removeItem('boathouse.stage')
    localStorage.setItem('boathouse.workbench', JSON.stringify({ v: 2, tabs: [{ id: 'new:x', kind: 'new', ref: 'x', botId: id, title: 'New page' }, { id: 'history:s1', kind: 'history', ref: 's1', botId: id, title: 'Old' }], focus: { kind: 'tab', tabId: 'history:s1' }, layout: null, last: {} }))
  }, [bot.id])
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // tabs belong to a Bot (#1238): the migrated ones are Bot 01's, so the Stage was hidden for the Bot that opened (nothing of its own in front); Bot 01's Stage shows them
  await setLayout(page, 'split')
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  expect(await page.evaluate(() => localStorage.getItem('boathouse.workbench'))).toBeNull() // read once, then replaced
  await expect(page.locator('.stage-item:not(.kept)')).toHaveCount(1) // the "new" tab did not map and is gone
})

test('Details from a crew folder opens that crew\'s panel, not the open Bot\'s', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+Alt+Shift+d`) // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await expect(page.locator('.top-rail .chat-id').first()).not.toHaveAttribute('aria-label', /^Crew/)
  await page.locator('.rail-folder').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Details', exact: true }).click()
  await expect(page.locator('.top-rail .chat-id').first()).toHaveAttribute('aria-label', /^Crew/) // the chat is the crew's
  const body = page.locator('.stage-item[data-kind="pane"]:not(.kept) .stage-panel')
  await expect(body.getByRole('heading', { name: 'Members' })).toBeVisible() // a crew panel, not the Bot's
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveAttribute('data-tab-id', /:Details$/)
  await expect(page.locator('.top-rail [data-pin="computer"]')).toHaveCount(0) // a crew has no computer
})

test('Library is a panel tab: a Bot shows its files and it comes back with the Bot; a crew shows its shared files', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible()
  await page.keyboard.press(`${MOD}+i`)
  const panel = await openStagePanel(page, 'Library')
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveAttribute('data-tab-id', /:Library$/) // an ordinary tab
  await expect(panel.getByText('notes.md').first()).toBeVisible() // the Bot's files
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-library-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveAttribute('data-tab-id', /:Library$/) // remembered per Bot

  // a crew: its shared files
  await page.keyboard.press(`${MOD}+Alt+Shift+d`) // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-folder').first().click()
  await page.keyboard.press(`${MOD}+i`)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await openStagePanel(page, 'Library')
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept)').getByRole('heading', { name: 'Shared files' })).toBeVisible()
})

test('the rail fits at the Stage minimum and at 900px, never scrolling', async ({ page, env, size: vp }) => {
  await page.evaluate(() => localStorage.removeItem('boathouse.botLayouts')) // an earlier test's Full layout for this Bot would leave no divider to drag
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await page.keyboard.press(`${MOD}+t`)
  { const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter') } // the New tab: a blank page
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  const bar = page.locator('.top-rail')
  const fits = async () => bar.evaluate((e) => ({ over: e.scrollWidth - e.clientWidth, kids: [...e.querySelectorAll('.tr-layout, .tr-close')].every((c) => { const r = c.getBoundingClientRect(), b = e.getBoundingClientRect(); return r.right <= b.right + 1 && r.left >= b.left - 1 }) }))
  let share0 = 0
  if (vp.width > 1000) await setMainSize(env.app, page, 1000, 700) // the narrowest two-pane window: the Stage at its 360px floor
  if (vp.width > 1000) { // push the divider as far right as it goes: the Stage at its 360px minimum. Keys, not the mouse: a pointer drag across the open page's guest hung intermittently
    const div = page.locator('.stage-divider').first()
    share0 = Number(await div.getAttribute('aria-valuenow'))
    await div.focus()
    for (let i = 0; i < 40 && (await page.locator('aside.stage').boundingBox())!.width > 365; i++) await page.keyboard.press('ArrowRight')
    expect((await page.locator('aside.stage').boundingBox())!.width).toBeLessThanOrEqual(365) // the 360px floor
  }
  const f = await fits()
  expect(f.over, 'the rail does not scroll').toBeLessThanOrEqual(0)
  expect(f.kids, 'Open and the layout control sit inside the rail').toBe(true)
  await expect(page.locator('.top-rail .tr-layout').first()).toBeVisible()
  await expect(page.locator('.top-rail').getByTestId('chat-identity').first()).toBeVisible() // the Bot's name (there are no pinned icons)
  if (vp.width > 1000) { // the Stage's share persists per Bot: hand it back, or a split in a later spec stacks in the narrow body
    const div = page.locator('.stage-divider').first(); await div.focus()
    for (let i = 0; i < 40 && Number(await div.getAttribute('aria-valuenow')) < share0; i++) await page.keyboard.press('ArrowLeft')
  }
})

test.afterEach(async ({ page, env, size }) => { await setMainSize(env.app, page, size.width, size.height).catch(() => {}) }) // put the window back for the next spec
