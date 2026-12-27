import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { shotPath } from '../shot'

// Tab groups in the top tabs: the tab menu's group rows act on a whole selection, a group's name moves the group (beside another one, never into it), folds it on a click and edits it on a right-click,
// and a dragged tab lands in the slot the others opened for it. At both window sizes. Fixture pages only (a local server), no model.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => { const n = (req.url ?? '/').slice(1); res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>${n}</title><body><h1>${n}</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const strip = (page: Page) => page.locator('.top-rail .bs-scroll')
const tab = (page: Page, name: string) => page.locator('.top-rail .bs-tab[data-tab-id]').filter({ has: page.locator('.bs-title', { hasText: new RegExp(`^${name}$`) }) })
const order = (page: Page) => page.locator('.top-rail .bs-list .bs-tab .bs-title').allTextContents()
const chip = (page: Page, name: string) => page.locator('.top-rail .bs-gh', { hasText: name })
const group = (page: Page, name: string) => page.getByTestId('tab-group').filter({ has: page.locator('.bs-gh', { hasText: name }) })
const members = (page: Page, name: string) => group(page, name).locator('.bs-title').allTextContents()
const bubble = (page: Page) => page.getByTestId('group-bubble')
const line = (page: Page) => page.getByTestId('group-line')
const box = async (l: Locator) => (await l.boundingBox())!
const xAt = async (l: Locator, f: number) => { const b = await box(l); return b.x + b.width * f }

/** The first Bot's Stage with these pages as tabs (in this order), the first in front. `browser`: and one tab of the Bot's own browser. */
async function open(page: Page, names: string[], browser = false): Promise<void> {
  await page.locator('.rail .rail-bot').first().waitFor()
  await page.evaluate(([ns, p, own]) => {
    const bot = document.querySelector<HTMLElement>('.rail .rail-bot')!.dataset.id!
    const items = [...ns.map((n) => ({ kind: 'web', ref: `own${n}`, botId: bot, title: n })), ...(own ? [{ kind: 'browser', ref: bot, botId: bot, title: 'Browser' }] : [])]
    localStorage.setItem('boathouse.stage', JSON.stringify({ v: 3, items, current: `web:own${ns[0]}`, split: null, half: 0.5, shown: true, ratio: 0.58, mru: [] }))
    localStorage.setItem('boathouse.web.urls', JSON.stringify(Object.fromEntries(ns.map((n) => [`own${n}`, `http://127.0.0.1:${p}/${n}`]))))
    for (const k of ['groups', 'order', 'pinnedTabs']) localStorage.removeItem(`boathouse.browser.${k}`)
  }, [names, port, browser] as const)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await expect.poll(() => order(page)).toEqual(names)
  await tab(page, names[0]!).locator('.bs-body').click()
}
/** The strip at rest: tabs slide and groups glide after every change, and a box read on the way is not where the tab will be. */
async function settled(page: Page): Promise<void> {
  const read = () => page.locator('.top-rail :is(.bs-tab, .bs-gh)').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.x)}:${Math.round(r.width)}` }).join(' '))
  let was = await read()
  await expect(async () => { await page.waitForTimeout(150); const now = await read(), same = now === was; was = now; expect(same).toBe(true) }).toPass({ timeout: 10_000 })
}
/** Pick something up at `f` of its width, carry it to `x` as a hand does, and let go there. `held`: before the release, once the strip has answered. */
async function drag(page: Page, from: Locator, f: number, x: number, held?: () => Promise<void>): Promise<void> {
  await settled(page)
  const b = await box(from), sx = b.x + b.width * f, y = b.y + b.height / 2
  await page.mouse.move(sx, y); await page.mouse.down()
  await page.mouse.move(sx + (x > sx ? 1 : -1) * Math.min(12, Math.abs(x - sx) / 2), y, { steps: 3 })
  await page.mouse.move(x, y, { steps: 12 })
  await page.waitForTimeout(300) // the neighbours slide aside
  await page.mouse.move(x + 1, y)
  await held?.()
  await page.mouse.up(); await settled(page)
}
const menu = async (page: Page, on: Locator, row: string): Promise<void> => { await on.click({ button: 'right' }); await page.getByRole('menuitem', { name: row, exact: true }).click() }
/** The first selected by a plain click, the rest added with the platform's modifier. */
async function select(page: Page, names: string[]): Promise<void> {
  for (const [i, n] of names.entries()) await tab(page, n).locator('.bs-body').click(i ? { modifiers: [MOD] } : {})
  await expect(page.locator('.top-rail .bs-tab[data-sel]')).toHaveCount(names.length > 1 ? names.length : 0)
}
async function makeGroup(page: Page, names: string[], name: string): Promise<void> {
  await select(page, names)
  await menu(page, tab(page, names.at(-1)!), names.length > 1 ? `Add ${names.length} tabs to new group` : 'Add tab to new group')
  await expect(bubble(page)).toBeVisible() // the editor opens under the new group's name
  await bubble(page).getByLabel('Group name').fill(name)
  await page.keyboard.press('Enter'); await expect(bubble(page)).toHaveCount(0)
}
/** Where nothing of `el` is hidden behind something else: the class names of what covers it. */
const covered = (el: Locator) => el.evaluate((e) => {
  const r = e.getBoundingClientRect(), out: string[] = []
  for (const fx of [0.05, 0.5, 0.95]) for (let y = r.top + 6; y < r.bottom - 4; y += 12) { const at = document.elementFromPoint(r.left + r.width * fx, y); if (!at || !e.contains(at)) out.push(at?.className ?? 'nothing') }
  return out
})
const overlaps = async (a: Locator, b: Locator) => { const p = await box(a), q = await box(b); return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height }

test('the tab menu groups, adds and removes a whole selection', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page, ['Ant', 'Bee', 'Cat', 'Dog', 'Elk'], true)
  // Two tabs that were apart: one group, pulled together where the first of them sat.
  await makeGroup(page, ['Bee', 'Dog'], 'Work')
  expect(await members(page, 'Work')).toEqual(['Bee', 'Dog'])
  expect(await order(page)).toEqual(['Ant', 'Bee', 'Dog', 'Cat', 'Elk'])
  // Two more join it, after its last tab.
  await select(page, ['Ant', 'Elk'])
  await menu(page, tab(page, 'Elk'), 'Add 2 tabs to group…')
  await page.getByRole('menuitem', { name: 'Work' }).click()
  await expect.poll(() => members(page, 'Work')).toEqual(['Bee', 'Dog', 'Ant', 'Elk'])
  expect(await order(page)).toEqual(['Bee', 'Dog', 'Ant', 'Elk', 'Cat'])
  // A group that has them all is not offered; two leave from its middle and come after it.
  await select(page, ['Dog', 'Ant'])
  await tab(page, 'Ant').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Add 2 tabs to new group' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /to group…/ })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Remove 2 tabs from group', exact: true }).click()
  await expect.poll(() => members(page, 'Work')).toEqual(['Bee', 'Elk'])
  expect(await order(page)).toEqual(['Bee', 'Elk', 'Dog', 'Ant', 'Cat'])
  // What is drawn is the saved order, so "close tabs to the right" and the arrow keys agree with it.
  const drawn = await page.locator('.top-rail .bs-tab[data-tab-id]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId))
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('boathouse.browser.order')!) as string[])).toEqual(drawn)

  // A tab outside the selection is acted on alone, and the Bot's own tab is never grouped: not from its menu, nor as part of a selection.
  await tab(page, 'Cat').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Add tab to new group', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const bots = page.getByTestId('bot-tabs').locator('.bs-tab')
  await tab(page, 'Dog').locator('.bs-body').click(); await tab(page, 'Cat').locator('.bs-body').click({ modifiers: [MOD] }); await bots.locator('.bs-body').click({ modifiers: [MOD] })
  await expect(page.locator('.top-rail .bs-tab[data-sel]')).toHaveCount(3)
  await bots.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Close 3 tabs' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /group/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await menu(page, tab(page, 'Cat'), 'Add 2 tabs to new group')
  await bubble(page).getByLabel('Group name').fill('Pets'); await page.keyboard.press('Enter')
  expect(await members(page, 'Pets')).toEqual(['Dog', 'Cat'])
  await expect(bots).toHaveCount(1)

  // A pinned tab stays first, grouped or not.
  await menu(page, tab(page, 'Ant'), 'Pin tab')
  await expect.poll(async () => (await order(page))[0]).toBe('Ant')
  await select(page, ['Ant', 'Cat'])
  await menu(page, tab(page, 'Cat'), 'Add 2 tabs to group…'); await page.getByRole('menuitem', { name: 'Work' }).click()
  await expect.poll(() => members(page, 'Work')).toEqual(['Ant', 'Bee', 'Elk', 'Cat'])
  expect(await order(page)).toEqual(['Ant', 'Bee', 'Elk', 'Cat', 'Dog'])

  // Kept where groups always were: they are back after a reload.
  await page.reload(); await page.locator('.rail').waitFor(); await page.locator('.rail .rail-bot').first().click()
  await expect.poll(() => members(page, 'Pets')).toEqual(['Dog'])
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('boathouse.browser.groups')!) as { name: string; tabs: string[] }[]).map((g) => [g.name, g.tabs.length]))).toEqual([['Work', 4], ['Pets', 1]])
})

test('a group moves by its name, beside another group and never into it; a click folds it, a right-click edits it', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  await open(page, ['Ant', 'Bee', 'Cat', 'Dog', 'Elk'])
  await makeGroup(page, ['Ant', 'Bee'], 'Work')
  await makeGroup(page, ['Dog', 'Elk'], 'Pets')
  await tab(page, 'Cat').locator('.bs-body').click(); await settled(page)
  const whole = async (want: string[]) => { await expect.poll(() => order(page)).toEqual(want); expect(await members(page, 'Work')).toEqual(['Ant', 'Bee']); expect(await members(page, 'Pets')).toEqual(['Dog', 'Elk']) }

  // Over the first half of the other group: before all of it. A line shows the gap.
  await drag(page, chip(page, 'Work'), 0.4, await xAt(group(page, 'Pets'), 0.35), async () => {
    const l = await box(line(page)), cat = await box(tab(page, 'Cat')), pets = await box(group(page, 'Pets'))
    expect(l.x).toBeGreaterThanOrEqual(cat.x + cat.width - 1); expect(l.x + l.width).toBeLessThanOrEqual(pets.x + 1)
    await page.locator('.top-rail').screenshot({ path: shotPath('tab-groups', `${info.project.name}-drag.png`) })
  })
  await whole(['Cat', 'Ant', 'Bee', 'Dog', 'Elk'])
  await expect(line(page)).toHaveCount(0)
  // Over its second half: after all of it. Back over a loose tab: before that.
  await drag(page, chip(page, 'Work'), 0.4, await xAt(group(page, 'Pets'), 0.7)); await whole(['Cat', 'Dog', 'Elk', 'Ant', 'Bee'])
  await drag(page, chip(page, 'Pets'), 0.4, await xAt(tab(page, 'Cat'), 0.2)); await whole(['Dog', 'Elk', 'Cat', 'Ant', 'Bee'])
  // Over its own tabs nothing moves, and no line is drawn; past the last tab, on the + button, it goes last.
  await drag(page, chip(page, 'Work'), 0.4, await xAt(tab(page, 'Bee'), 0.6), async () => { await expect(line(page)).toHaveCount(0) }); await whole(['Dog', 'Elk', 'Cat', 'Ant', 'Bee'])
  await drag(page, chip(page, 'Pets'), 0.4, await xAt(page.getByTestId('new-tab-btn'), 0.5)); await whole(['Cat', 'Ant', 'Bee', 'Dog', 'Elk'])
  await expect(chip(page, 'Work')).toHaveAttribute('aria-expanded', 'true') // no drag folded it

  // The name is in the title bar's row, and it is the page that gets the press: the strip's box is out of the window-drag area, and nothing in it is a region of its own.
  const region = (l: Locator) => l.evaluate((e) => { const c = getComputedStyle(e); return c.getPropertyValue('-webkit-app-region') || c.getPropertyValue('app-region') })
  expect(await region(strip(page))).toBe('no-drag')
  expect(await region(chip(page, 'Work'))).not.toBe('drag')
  await chip(page, 'Work').click()
  await expect(chip(page, 'Work')).toHaveAttribute('aria-expanded', 'false'); await expect(tab(page, 'Ant')).toBeHidden()
  // A click whose hand slips a few pixels is still a click.
  await settled(page)
  const c = await box(chip(page, 'Work')), y = c.y + c.height / 2
  await page.mouse.move(c.x + 14, y); await page.mouse.down(); await page.mouse.move(c.x + 20, y, { steps: 6 }); await page.mouse.up()
  await expect(chip(page, 'Work')).toHaveAttribute('aria-expanded', 'true'); await expect(tab(page, 'Ant')).toBeVisible()
  await whole(['Cat', 'Ant', 'Bee', 'Dog', 'Elk'])

  // The editor and the tab menu open over the page's toolbar, not under it.
  await chip(page, 'Work').click({ button: 'right' })
  await expect(bubble(page).getByLabel('Group name')).toHaveValue('Work')
  const bar = page.locator('.stage-item[data-kind="web"]:not(.kept) .wtb')
  expect(await overlaps(bubble(page), bar)).toBe(true)
  expect(await covered(bubble(page))).toEqual([])
  await page.screenshot({ path: shotPath('tab-groups', `${info.project.name}-editor.png`) })
  await page.keyboard.press('Escape'); await expect(bubble(page)).toHaveCount(0)
  await tab(page, 'Bee').click({ button: 'right' })
  const tabMenu = page.getByRole('menu', { name: 'Tab menu' })
  await expect(tabMenu).toBeVisible()
  expect(await overlaps(tabMenu, bar)).toBe(true)
  expect(await covered(tabMenu)).toEqual([])
  await page.keyboard.press('Escape')

  // A group gives way with the strip, down to its icons: in the small window it does not scroll, and both names are in sight.
  await setMainSize(env.app, page, 900, 600); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(900); await settled(page)
  expect(await strip(page).evaluate((s) => s.scrollWidth - s.clientWidth)).toBeLessThanOrEqual(1)
  const s = await box(strip(page))
  for (const n of ['Work', 'Pets']) { const b = await box(chip(page, n)); expect(b.x).toBeGreaterThanOrEqual(s.x - 0.5); expect(b.x + b.width).toBeLessThanOrEqual(s.x + s.width + 0.5) }
  await page.locator('.top-rail').screenshot({ path: shotPath('tab-groups', `${info.project.name}-900.png`) })
})

test('a tab let go in the slot the others opened lands there, in or out of the group; the very end is out', async ({ page }) => {
  test.setTimeout(120_000)
  await open(page, ['Ant', 'Bee', 'Cat', 'Dog'])
  await makeGroup(page, ['Bee'], 'Work')
  await menu(page, tab(page, 'Cat'), 'Add tab to group…'); await page.getByRole('menuitem', { name: 'Work' }).click()
  await tab(page, 'Dog').locator('.bs-body').click()
  const is = async (want: string[], inside: string[]) => { await expect.poll(() => order(page)).toEqual(want); expect(await members(page, 'Work')).toEqual(inside) }
  // Picked up and let go on its own place: it stays there, and in its group.
  await drag(page, tab(page, 'Cat'), 0.25, await xAt(tab(page, 'Cat'), 0.8)); await is(['Ant', 'Bee', 'Cat', 'Dog'], ['Bee', 'Cat'])
  await drag(page, tab(page, 'Dog'), 0.2, await xAt(tab(page, 'Dog'), 0.8)); await is(['Ant', 'Bee', 'Cat', 'Dog'], ['Bee', 'Cat'])
  // Into the slot between the two: it joins there. Out into the slot after the loose tab: it leaves.
  await drag(page, tab(page, 'Dog'), 0.2, await xAt(tab(page, 'Cat'), 0.2)); await is(['Ant', 'Bee', 'Dog', 'Cat'], ['Bee', 'Dog', 'Cat'])
  await drag(page, tab(page, 'Dog'), 0.6, await xAt(tab(page, 'Ant'), 0.8)); await is(['Ant', 'Dog', 'Bee', 'Cat'], ['Bee', 'Cat'])
  // Past the last tab, where a hand that means "last" ends up: on the + button.
  await drag(page, tab(page, 'Bee'), 0.4, await xAt(page.getByTestId('new-tab-btn'), 0.5)); await is(['Ant', 'Dog', 'Cat', 'Bee'], ['Cat'])
  // The last tab of the strip, in a group of its own: the same place takes it out, though it has nowhere to move.
  await menu(page, tab(page, 'Bee'), 'Add tab to group…'); await page.getByRole('menuitem', { name: 'Work' }).click()
  await is(['Ant', 'Dog', 'Cat', 'Bee'], ['Cat', 'Bee'])
  await drag(page, tab(page, 'Bee'), 0.4, await xAt(page.getByTestId('new-tab-btn'), 0.5)); await is(['Ant', 'Dog', 'Cat', 'Bee'], ['Cat'])
})

test('the fade on a cut-off strip goes when nothing is cut off, whatever ends while a tab slides', async ({ page }) => {
  await open(page, ['Ant', 'Bee'])
  await settled(page)
  // Joining a group makes two tabs smaller: the last tab slides in, and the old front tab's fill ends its own transition on the way.
  await strip(page).evaluate((s) => {
    const last = [...s.querySelectorAll('.bs-tab')].at(-1)!
    last.animate([{ transform: 'translateX(120px)' }, { transform: 'none' }], 200)
    setTimeout(() => last.dispatchEvent(new TransitionEvent('transitionend', { bubbles: true, propertyName: 'background-color' })), 40)
    setTimeout(() => last.animate([{ transform: 'translateX(120px)' }, { transform: 'none' }], 200), 150) // and the next one starts before the first is over
  })
  await expect(strip(page)).toHaveAttribute('data-cut-r', '') // the slide is what it measured
  await expect(strip(page)).not.toHaveAttribute('data-cut-r', /.*/, { timeout: 2000 })
})
