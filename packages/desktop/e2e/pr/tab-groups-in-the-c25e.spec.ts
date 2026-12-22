import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'

// Tab groups in the top rail's tab bar: make one from the tab menu (one tab or a selection), name and recolour it, fold it, drag tabs in and out, drag the chip to move it, ungroup, close, and find it again after a reload.
// Fixture pages only (a local server), no model.
const SHOTS = process.env.TAB_GROUP_SHOTS ?? join(tmpdir(), 'tab-groups-in-the-c25e-shots')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const KEY = 'boathouse.browser.groups'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Page ${p.slice(1)}</title><body style="margin:0"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const rail = (page: Page) => page.locator('.top-rail')
const chips = (page: Page) => rail(page).locator('.bs-list .bs-tab')
const titles = (page: Page) => chips(page).locator('.bs-title').allTextContents()
const tab = (page: Page, name: string) => rail(page).locator('.bs-list .bs-tab').filter({ has: page.locator('.bs-title', { hasText: new RegExp(`^${name}$`) }) })
const groups = (page: Page) => rail(page).getByTestId('tab-group')
const group = (page: Page, name: string) => groups(page).filter({ has: page.locator('.bs-gt', { hasText: new RegExp(`^${name}$`) }) })
const members = (g: Locator) => g.locator('.bs-tab .bs-title').allTextContents()
const bubble = (page: Page) => page.getByTestId('group-bubble')
const saved = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as { name: string; color: string; collapsed: boolean; tabs: string[] }[], KEY)

async function openPages(page: Page, names: string[]): Promise<void> {
  for (const n of names) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`); await expect(page.getByTestId('newtab')).toBeVisible()
    await gotoUrl(page, `http://127.0.0.1:${port}/${n}`)
    await expect(tab(page, `Page ${n}`)).toHaveCount(1)
  }
}
/** The Details panel as a tab (⌘⇧I). A loaded page keeps the keys in its webview, and can pull focus back after a blur: press until the tab is there. */
async function openDetails(page: Page): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+Shift+i`)
    await expect(tab(page, 'Details')).toHaveCount(1, { timeout: 2000 })
  }).toPass({ timeout: 30_000 })
}
/** The strip at rest: tabs slide to their places after every change (FLIP), and a box read mid-slide is not where the tab will be. */
async function settled(page: Page): Promise<void> {
  const read = () => page.evaluate(() => [...document.querySelectorAll('.top-rail .bs-tab, .top-rail .bs-gh')].map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.x)}:${Math.round(r.width)}` }).join(' '))
  let was = await read()
  await expect(async () => { await page.waitForTimeout(120); const now = await read(), same = now === was; was = now; expect(same).toBe(true) }).toPass({ timeout: 10_000 })
}
/** Pick `from` up and let it go on the left or right part of `to` (HTML drag and drop, as the owner does it). */
async function drag(page: Page, from: Locator, to: Locator, side: 'left' | 'right' = 'left'): Promise<void> {
  await settled(page)
  const s = (await from.boundingBox())!, t = (await to.boundingBox())!
  const sx = s.x + Math.min(s.width / 2, 20), sy = s.y + s.height / 2, tx = side === 'left' ? t.x + Math.min(8, t.width / 4) : t.x + t.width - Math.min(8, t.width / 4)
  await page.mouse.move(sx, sy); await page.mouse.down()
  await page.mouse.move(sx + (tx > sx ? 12 : -12), sy, { steps: 3 })
  await page.mouse.move(tx, t.y + t.height / 2, { steps: 12 }); await page.mouse.up()
}
/** Open the tab menu on a tab and take one of its rows. */
async function menu(page: Page, on: Locator, row: string | RegExp): Promise<void> {
  await on.click({ button: 'right' })
  await page.getByRole('menuitem', { name: row }).click()
}
async function fresh(page: Page, bot: number): Promise<void> {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.evaluate((k) => localStorage.removeItem(k), KEY)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(bot).click()
}

test('top rail tab groups: create, rename, recolour, collapse, drag in and out, move, ungroup, and they persist', async ({ page, size }) => {
  test.skip(size.width < 1000, 'five full-width tabs and a group need the wide window')
  test.setTimeout(240_000)
  await fresh(page, 0)
  await openPages(page, ['one', 'two', 'three', 'four'])
  await openDetails(page) // not a web page: any top tab can be grouped
  await expect.poll(() => titles(page)).toEqual(['Page one', 'Page two', 'Page three', 'Page four', 'Details'])

  // New group from the tab menu: the editor opens under the new chip; name it.
  await menu(page, tab(page, 'Page two'), 'Add tab to new group')
  await expect(bubble(page)).toBeVisible()
  await bubble(page).getByLabel('Group name').fill('Work')
  await page.keyboard.press('Enter')
  await expect(bubble(page)).toHaveCount(0)
  const work = group(page, 'Work')
  await expect(work).toHaveCount(1)
  expect(await members(work)).toEqual(['Page two'])
  // The chip is in the title bar row: its own no-drag box keeps it clickable there, as each tab's does.
  expect(await work.locator('.bs-gh > .bs-hit').evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region'))).toBe('no-drag')

  // Recolour from the chip's edit control: the chip, the underline and the swatch follow.
  const was = await work.getAttribute('data-c')
  const to = was === 'red' ? 'green' : 'red'
  await work.getByTestId('group-edit').click()
  await bubble(page).getByRole('radio', { name: to }).click()
  await expect(work).toHaveAttribute('data-c', to)
  await expect(bubble(page).getByRole('radio', { name: to })).toHaveAttribute('aria-checked', 'true')
  const tg = await work.evaluate((e) => getComputedStyle(e).getPropertyValue('--tg').trim())
  expect(tg).not.toBe('')
  await page.keyboard.press('Escape')
  await expect(bubble(page)).toHaveCount(0)
  // A right-click on the chip opens the same editor.
  await work.locator('.bs-gh').click({ button: 'right' })
  await expect(bubble(page).getByLabel('Group name')).toHaveValue('Work')
  await page.keyboard.press('Escape')

  // Add to group <name>, from another tab's menu (a panel tab, not a page).
  await tab(page, 'Details').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add tab to group' }).click()
  await page.getByRole('menuitem', { name: 'Work' }).click()
  await expect.poll(() => members(work)).toEqual(['Page two', 'Details'])
  await expect.poll(() => titles(page)).toEqual(['Page one', 'Page two', 'Details', 'Page three', 'Page four']) // it moved next to its group
  // Remove from group.
  await menu(page, tab(page, 'Details'), 'Remove from group')
  await expect.poll(() => members(work)).toEqual(['Page two'])

  // A multi-selection (click, then cmd-click) becomes one group; the tabs are pulled together.
  await tab(page, 'Page one').locator('.bs-body').click()
  await tab(page, 'Page four').locator('.bs-body').click({ modifiers: [MOD] })
  await menu(page, tab(page, 'Page four'), 'Add 2 tabs to new group')
  await bubble(page).getByLabel('Group name').fill('Pair')
  await page.keyboard.press('Enter')
  const pair = group(page, 'Pair')
  await expect.poll(() => members(pair)).toEqual(['Page one', 'Page four'])
  await expect(groups(page)).toHaveCount(2)
  expect(await pair.getAttribute('data-c')).not.toBe(await work.getAttribute('data-c')) // a colour not in use yet
  // Ungroup: the tabs stay open, the group is gone.
  await pair.getByTestId('group-edit').click()
  await bubble(page).getByRole('menuitem', { name: 'Ungroup' }).click()
  await expect(groups(page)).toHaveCount(1)
  await expect(chips(page)).toHaveCount(5)

  // Drag a tab between grouped tabs: it joins. Drag another onto the chip: it joins at the start.
  await drag(page, tab(page, 'Page three'), tab(page, 'Page two'), 'left')
  await expect.poll(() => members(work)).toEqual(['Page three', 'Page two'])
  await drag(page, tab(page, 'Page four'), work.locator('.bs-gh'), 'left')
  await expect.poll(() => members(work)).toEqual(['Page four', 'Page three', 'Page two'])
  // Drag one out, onto a tab outside the group: it leaves.
  await drag(page, tab(page, 'Page three'), tab(page, 'Details'), 'right')
  await expect.poll(() => members(work)).toEqual(['Page four', 'Page two'])
  await expect.poll(() => titles(page)).toEqual(['Page one', 'Page four', 'Page two', 'Details', 'Page three'])

  // Drag the chip: the whole group moves.
  await drag(page, work.locator('.bs-gt'), tab(page, 'Page three'), 'right')
  await expect.poll(() => titles(page)).toEqual(['Page one', 'Details', 'Page three', 'Page four', 'Page two'])
  expect(await members(work)).toEqual(['Page four', 'Page two'])
  await drag(page, work.locator('.bs-gt'), tab(page, 'Page one'), 'left')
  await expect.poll(() => titles(page)).toEqual(['Page four', 'Page two', 'Page one', 'Details', 'Page three'])

  // Collapse from the chip: the group's tab in front stays, the other folds away. Expand brings it back.
  await tab(page, 'Page two').locator('.bs-body').click()
  await expect(tab(page, 'Page two')).toHaveClass(/\bon\b/)
  await work.locator('.bs-gt').click()
  await expect(work).toHaveAttribute('data-collapsed', 'true')
  await expect(work.locator('.bs-gt')).toHaveAttribute('aria-expanded', 'false')
  await expect(tab(page, 'Page two')).toBeVisible()
  await expect(tab(page, 'Page four')).toBeHidden()
  // A collapsed group with no tab in front is only its chip.
  await tab(page, 'Page one').locator('.bs-body').click()
  await expect(tab(page, 'Page two')).toBeHidden()
  await expect(work.locator('.bs-gh')).toBeVisible()

  // Reload: the group, its name, colour, members and fold are all still there.
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(0).click()
  await expect(work).toHaveCount(1)
  await expect(work).toHaveAttribute('data-c', to)
  await expect(work).toHaveAttribute('data-collapsed', 'true')
  expect((await saved(page)).map((g) => [g.name, g.color, g.collapsed, g.tabs.length])).toEqual([['Work', to, true, 2]])
  await work.locator('.bs-gt').click()
  await expect(work).not.toHaveAttribute('data-collapsed', 'true')
  await expect.poll(() => members(work)).toEqual(['Page four', 'Page two'])
  await expect(tab(page, 'Page four')).toBeVisible()

  // Closing a grouped tab prunes it; closing the group closes its tabs and deletes it.
  await tab(page, 'Page four').hover()
  await tab(page, 'Page four').locator('.bs-x').click()
  await expect.poll(() => members(work)).toEqual(['Page two'])
  await expect.poll(async () => (await saved(page)).map((g) => g.tabs.length)).toEqual([1])
  await work.getByTestId('group-edit').click()
  await bubble(page).getByRole('menuitem', { name: 'Close group' }).click()
  await expect(groups(page)).toHaveCount(0)
  await expect(tab(page, 'Page two')).toHaveCount(0)
  await expect.poll(() => saved(page)).toEqual([])
  await expect.poll(() => titles(page)).toEqual(['Page one', 'Details', 'Page three'])
})

test('top rail tab groups: screenshots (the theme, and its T3 Chat counterpart)', async ({ page, env, theme, size }) => {
  test.skip(size.width < 1000, 'the grouped bar is shown at the wide size')
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  await fresh(page, 1)
  await openPages(page, ['alpha', 'beta', 'gamma', 'delta'])
  await openDetails(page)
  const name = async (n: string) => { await bubble(page).getByLabel('Group name').fill(n); await page.keyboard.press('Enter'); await expect(bubble(page)).toHaveCount(0) }
  await menu(page, tab(page, 'Page alpha'), 'Add tab to new group'); await name('Research')
  await tab(page, 'Page beta').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Add tab to group' }).click(); await page.getByRole('menuitem', { name: 'Research' }).click()
  await menu(page, tab(page, 'Page delta'), 'Add tab to new group'); await name('Ship')
  await tab(page, 'Details').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Add tab to group' }).click(); await page.getByRole('menuitem', { name: 'Ship' }).click()
  await group(page, 'Research').getByTestId('group-edit').click(); await bubble(page).getByRole('radio', { name: 'blue' }).click(); await page.keyboard.press('Escape')
  await group(page, 'Ship').getByTestId('group-edit').click(); await bubble(page).getByRole('radio', { name: 'green' }).click(); await page.keyboard.press('Escape')
  await expect(groups(page)).toHaveCount(2)
  await tab(page, 'Page beta').locator('.bs-body').click() // the tab in front is a grouped one
  await page.mouse.move(600, 500)
  const shots = async (tag: string) => {
    await settled(page); await page.waitForTimeout(300) // widths and the old front tab's fill ease out
    const r = (await rail(page).boundingBox())!
    const x = Math.max(0, (await rail(page).locator('.tr-stage').boundingBox())!.x - 24)
    const clip = { x, y: 0, width: size.width - x, height: r.y + r.height + 60 }
    await page.screenshot({ path: `${SHOTS}/${tag}-expanded.png`, clip })
    await group(page, 'Ship').locator('.bs-gt').click()
    await expect(group(page, 'Ship')).toHaveAttribute('data-collapsed', 'true')
    await page.mouse.move(600, 500); await page.waitForTimeout(400) // the fold animates
    await page.screenshot({ path: `${SHOTS}/${tag}-collapsed.png`, clip })
    await group(page, 'Research').getByTestId('group-edit').click()
    await expect(bubble(page)).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/${tag}-editor.png`, clip: { ...clip, height: 420 } })
    await page.keyboard.press('Escape')
    await group(page, 'Ship').locator('.bs-gt').click()
    await expect(group(page, 'Ship')).not.toHaveAttribute('data-collapsed', 'true')
  }
  await shots(theme)
  // The chip reads on its colour in both palettes: the ink is the other end of the scale from the fill.
  const ink = await group(page, 'Research').locator('.bs-gh').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.color] })
  expect(ink[0]).not.toBe(ink[1])
  // The T3 Chat theme of the same base (light or dark) uses the same group palette.
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const st = await (await fetch(`${env.url}/api/settings`, { headers: hdr })).json() as Record<string, unknown>
  const t3 = theme === 'light' ? 't3-chat' : 't3-chat-dark'
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify({ ...st, theme: t3 }) })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme-id', t3)
  await expect(groups(page)).toHaveCount(2)
  expect(await group(page, 'Research').locator('.bs-gh').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.color] })).toEqual(ink)
  await tab(page, 'Page beta').locator('.bs-body').click()
  await page.mouse.move(600, 500)
  await shots(t3)
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr, body: JSON.stringify({ ...st, theme }) })
})
