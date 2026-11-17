import { expect, setMainSize, test } from '../fixtures'
import { dismissAddress } from '../stage'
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
  await page.locator('.rail .rail-bot').first().click()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.wb-strip, .wb-tab, .wb-newtab')).toHaveCount(0)
  // Open and the switcher sit LEFT of the corner; the ⌘I button stays in the corner and nothing covers it.
  await expect(page.locator('.cs-float .stage-open')).toBeVisible()
  const toggle = page.locator('.cs-chat .chat-float [data-shortcut="details"]')
  const openBox = (await page.locator('.cs-float .stage-open').boundingBox())!
  const tg = (await toggle.boundingBox())!
  expect(openBox.x + openBox.width).toBeLessThanOrEqual(tg.x)
  expect(openBox.height).toBe(32)
  await toggle.click() // clickable while Open is visible: it shows the panel
  await expect(stage).toHaveAttribute('data-stage', 'on')
  // Stage open, nothing in it: the first-run card and the same corner. [switcher] [Open] [⌘I button]: visible, not overlapped, clickable.
  const panelBtn = page.locator('.stage-bar [data-shortcut="details"]')
  await expect(panelBtn).toBeVisible()
  await expect(page.locator('.stage-bar .stage-open')).toBeVisible()
  const ob = (await page.locator('.stage-bar .stage-open').boundingBox())!, pb = (await panelBtn.boundingBox())!
  expect(ob.x + ob.width).toBeLessThanOrEqual(pb.x)
  expect(ob.height).toBe(32)
  await panelBtn.click({ trial: true }) // actionability: nothing covers it
  await expect(page.locator('.stage-bar .btn[aria-label^="Close "]')).toHaveCount(0) // no stray close between the segments and the switcher
  await shot('empty')
  await panelBtn.click()
  await expect(stage).toHaveAttribute('data-stage', 'off')

  // ⌘T: the Open box. The three rows, no Chrome import yet so nothing under them and no error.
  await page.keyboard.press(`${MOD}+t`)
  const box = page.getByRole('dialog', { name: 'Open' })
  await expect(box.getByRole('combobox')).toBeFocused()
  await expect(box.getByRole('combobox')).toHaveAttribute('placeholder', 'Type a web address, search, or a file name')
  const rows = box.getByRole('option') // recent pages from earlier specs in the same worker may follow these three
  await expect(rows.nth(0)).toContainText('New browser page'); await expect(rows.nth(1)).toContainText('Open a file'); await expect(rows.nth(2)).toContainText('From Library')
  await shot('open-box')

  // New browser page: always works, not Dev-mode only.
  await box.getByRole('option', { name: /New browser page/ }).click()
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  await expect(stage).toHaveAttribute('data-stage', 'on')
  await expect(page.locator('.stage-item[data-kind="web"]')).toBeVisible()
  await expect(page.locator('.stage .web-bar')).toBeVisible()

  // Open a file…: Library files by name; Enter opens one; Shift+Enter opens the next beside it.
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('option', { name: /Open a file/ }).click()
  await box.getByRole('combobox').fill('notes')
  await expect(box.getByRole('option').first()).toContainText('notes')
  await page.keyboard.press('Enter')
  await expect(page.locator('.stage-item[data-kind="file"]')).toHaveCount(1)
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('combobox').fill('extra-1')
  await expect(box.getByRole('option').filter({ hasText: 'extra-1.md' })).toBeVisible()
  await box.getByRole('option').filter({ hasText: 'extra-1.md' }).click({ modifiers: ['Shift'] })
  await expect(page.locator('.stage-item.split')).toHaveCount(2) // open beside: two at most

  // The switcher lists what is not a tab of the strip (the page is a tab), grouped, with a close ×; the count follows.
  const sw = page.locator('.stage .sw-btn')
  await shot('split')
  await expect(sw).toContainText('2 open')
  await sw.click()
  const menu = page.getByRole('menu', { name: 'Open on the Stage' })
  await expect(menu.getByRole('group', { name: 'Yours' }).locator('.sw-row')).toHaveCount(2)
  await shot('switcher')
  await page.getByRole('button', { name: /^Close tab New page/ }).click() // the page is a tab: its × closes it
  await expect(sw).toContainText('2 open')
  await page.keyboard.press('Escape') // the menu first
  await expect(menu).toHaveCount(0)
  await page.keyboard.press('Escape') // then leaves the split
  await expect(page.locator('.stage-item.split')).toHaveCount(0)

  // ⌘[ ⌘] step, Ctrl+Tab goes to the most recent; the details panel is an item on the Stage.
  const cur = () => page.locator('.stage-item:not(.kept)').first().getAttribute('data-tab')
  const a = await cur()
  await page.keyboard.press(`${MOD}+BracketRight`)
  const b = await cur()
  expect(b).not.toBe(a)
  await page.keyboard.press('Control+Tab')
  expect(await cur()).toBe(a)
  // The Stage is the ⌘I panel: segments Browser · Computer · Details · Context; the choice is remembered per Bot.
  const segs = page.locator('.stage-seg')
  await expect(segs.getByRole('button').first()).toHaveText('Browser')
  await expect(segs.getByRole('button', { name: 'Details' })).toBeVisible()
  await segs.getByRole('button', { name: 'Details' }).click()
  await expect(page.locator('.stage-seg-body .stage-panel')).toBeVisible()
  await shot('details')
  if (await segs.getByRole('button', { name: 'Computer' }).count()) { await segs.getByRole('button', { name: 'Computer' }).click(); await expect(page.locator('.stage-seg-body .stage-panel')).toBeVisible(); await shot('computer') }
  await segs.getByRole('button', { name: 'Browser' }).click()
  await shot('browser')
  await segs.getByRole('button', { name: 'Details' }).click()
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.stage-seg').getByRole('button', { name: 'Details' })).toHaveAttribute('aria-pressed', 'true') // remembered per Bot
  await page.locator('.stage-seg').getByRole('button', { name: 'Browser' }).click()
  await expect(page.locator('.stage .sw-btn')).toContainText('2 open')

  // ⌘I hides and shows the panel; items stay open. ⌘W closes the current item, then the Stage hides when none are left; the chat stays.
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.cs-float .sw-btn')).toContainText('2 open')
  await page.keyboard.press(`${MOD}+i`)
  await expect(stage).toHaveAttribute('data-stage', 'on')
  for (let i = 0; i < 3; i++) { await page.keyboard.press(`${MOD}+w`); if (await stage.getAttribute('data-stage') === 'off') break }
  await expect(stage).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.cs-chat')).toBeVisible()
  await shot('hidden')
})

test('Stage: divider resizes within bounds and the width survives a reload', async ({ page, size: vp }) => {
  test.skip(vp.width < 1000, 'the divider needs both sides side by side')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /New browser page/ }).click()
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

test('Stage at 900px: chat or Stage one at a time, with a back chevron', async ({ page, size: vp, theme }) => {
  test.skip(vp.width > 1000, 'the narrow layout')
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /New browser page/ }).click()
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  await expect(page.locator('.cs-chat')).toBeHidden() // the Stage has the window
  await expect(page.locator('.stage')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/900-stage-${theme}.png` })
  await page.getByRole('button', { name: 'Back to chat' }).click()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'off')
  await expect(page.locator('.cs-float .sw-btn')).toContainText('1 open') // the page is still open: the switcher brings it back
  await page.locator('.cs-float .sw-btn').click()
  await page.getByRole('menuitem', { name: /New page/ }).first().click()
  await expect(page.locator('.stage')).toBeVisible()
})

test('Deep links open files on the Stage and old workbench state migrates', async ({ page, env }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = await (await fetch(env.url + '/api/agents', { headers: auth })).json() as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  await page.evaluate(([id]) => {
    localStorage.removeItem('boathouse.stage')
    localStorage.setItem('boathouse.workbench', JSON.stringify({ v: 2, tabs: [{ id: 'new:x', kind: 'new', ref: 'x', botId: id, title: 'New page' }, { id: 'history:s1', kind: 'history', ref: 's1', botId: id, title: 'Old' }], focus: { kind: 'tab', tabId: 'history:s1' }, layout: null, last: {} }))
  }, [bot.id])
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  expect(await page.evaluate(() => localStorage.getItem('boathouse.workbench'))).toBeNull() // read once, then replaced
  await expect(page.locator('.stage .sw-btn')).toContainText('1 open') // the "new" tab did not map and is gone
})

test('Details from a crew folder opens that crew\'s panel, not the open Bot\'s', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+Shift+t`) // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await expect(page.locator('.cs-chat .chat-id').first()).not.toHaveAttribute('aria-label', /^Crew/)
  await page.locator('.rail-folder').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Details', exact: true }).click()
  await expect(page.locator('.cs-chat .chat-id').first()).toHaveAttribute('aria-label', /^Crew/) // the chat is the crew's
  const body = page.locator('.stage-seg-body .stage-panel')
  await expect(body.getByRole('heading', { name: 'Members' })).toBeVisible() // a crew panel, not the Bot's
  await expect(page.locator('.stage-seg').getByRole('button', { name: 'Details' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.stage-seg').getByRole('button', { name: 'Computer' })).toHaveCount(0) // a crew has no computer
})

test('Library is a segment: a Bot shows its files and it is remembered; a crew shows its shared files', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible()
  await page.keyboard.press(`${MOD}+i`)
  const segs = page.locator('.stage-seg')
  // order: Browser · Computer · Details · Library · Context
  const names = await segs.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(names.indexOf('Library')).toBe(names.indexOf('Details') + 1)
  await segs.getByRole('button', { name: 'Library' }).click()
  const panel = page.locator('.stage-seg-body').getByRole('region', { name: 'Library', exact: true })
  await expect(panel.getByText('notes.md').first()).toBeVisible() // the Bot's files
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-library-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+i`) // an empty Stage is not restored; the segment is
  await expect(page.locator('.stage-seg').getByRole('button', { name: 'Library' })).toHaveAttribute('aria-pressed', 'true') // remembered per Bot
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('boathouse.pane:')).length)).toBeGreaterThan(0)

  // a crew: its shared files
  await page.keyboard.press(`${MOD}+Shift+t`) // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-folder').first().click()
  await page.keyboard.press(`${MOD}+i`)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await page.locator('.stage-seg').getByRole('button', { name: 'Library' }).click()
  await expect(page.locator('.stage-seg-body').getByRole('heading', { name: 'Shared files' })).toBeVisible()
})

test('the segmented control fits at the Stage minimum and at 900px, never scrolling', async ({ page, env, size: vp }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press(`${MOD}+Shift+t`) // Dev mode: Context joins, five segments
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByRole('dialog', { name: 'Open' }).getByRole('option', { name: /New browser page/ }).click()
  await dismissAddress(page) // a blank page opens the Open box on its address: this test is about the Stage, not the address
  const bar = page.locator('.stage-bar')
  await expect(page.locator('.stage-seg button')).toHaveCount(5)
  const fits = async () => bar.evaluate((e) => ({ over: e.scrollWidth - e.clientWidth, kids: [...e.children].every((c) => { const r = c.getBoundingClientRect(), b = e.getBoundingClientRect(); return r.right <= b.right + 1 && r.left >= b.left - 1 }) }))
  if (vp.width > 1000) await setMainSize(env.app, page, 1000, 700) // the narrowest two-pane window: the Stage at its 360px floor
  if (vp.width > 1000) { // drag the divider as far right as it goes: the Stage at its 360px minimum
    const d = (await page.locator('.stage-divider').boundingBox())!
    await page.mouse.move(d.x + 4, d.y + 200); await page.mouse.down(); await page.mouse.move(vp.width, d.y + 200, { steps: 8 }); await page.mouse.up()
    expect((await page.locator('aside.stage').boundingBox())!.width).toBeLessThanOrEqual(365) // the 360px floor
    await expect(page.locator('.stage-seg .seg-lbl').first()).toBeHidden() // icons with tooltips at this width
  }
  const f = await fits()
  expect(f.over, 'the bar does not scroll').toBeLessThanOrEqual(0)
  expect(f.kids, 'every control sits inside the bar').toBe(true)
  await expect(page.locator('.stage-bar .stage-open')).toBeVisible()
  await expect(page.locator('.stage-bar [data-shortcut="details"]')).toBeVisible()
})

test.afterEach(async ({ page, env, size }) => { await setMainSize(env.app, page, size.width, size.height).catch(() => {}) }) // put the window back for the next spec
