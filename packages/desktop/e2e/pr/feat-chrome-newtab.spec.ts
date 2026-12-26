import http from 'node:http'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, setLayout } from '../stage'
import { shotPath } from '../shot'

// The Chrome-like New tab, its toolbar, the joined tab strip and the reordered ⋯ menu. Local pages only.
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); return void res.end() }
    res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${req.url}</title><body style="font:16px sans-serif;background:#fff;color:#222"><h1>${req.url}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.closeAllConnections(); srv.close() })

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']
/** Own shortcuts only: what other specs visited must not change what is on the page. */
const seedShortcuts = async (page: Page, names = NAMES) => {
  await page.evaluate(([names, base]) => localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: (names as string[]).map((title) => ({ title, url: `${base as string}/${title.toLowerCase()}` })), hidden: [], off: ['sites'] })), [names, base] as const)
  await page.reload(); await page.locator('.rail').waitFor()
}
const ntp = (page: Page) => page.getByTestId('newtab')
const box = (page: Page) => ntp(page).getByRole('combobox')
const tile = (page: Page, name: string) => ntp(page).locator('.ntp-sec[data-id="shortcuts"] .ntp-tilewrap', { has: page.locator('.ntp-tile-t', { hasText: new RegExp(`^${name}$`) }) })
const rect = async (l: Locator) => (await l.boundingBox())!
/** The box once it has stopped moving (the Stage slides in). */
const still = async (l: Locator) => {
  let was = await rect(l), n = 0 // still three times running: the Stage's slide in can start late on a busy machine
  await expect.poll(async () => { const now = await rect(l); n = JSON.stringify(now) === JSON.stringify(was) ? n + 1 : 0; was = now; return n >= 3 }, { intervals: [250], timeout: 15_000 }).toBe(true)
  return was
}
const toolbar = (page: Page) => page.locator('.stage-item:not(.kept) .wtb')

test('the New tab is laid out as Chrome\'s in split and full: face, big focused box, round tiles, its own toolbar', async ({ page, theme, size }) => {
  await seedShortcuts(page)
  await openNewTab(page)
  for (const layout of ['split', 'full'] as const) {
    await setLayout(page, layout)
    await expect(toolbar(page).getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Forward', exact: true })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'More', exact: true })).toBeVisible()
    await expect(toolbar(page).getByTestId('omnibox')).toBeVisible()
    await expect(toolbar(page).locator('.wtb-pick')).toHaveCount(0) // no page to point at
    await expect(page.locator('.top-rail .tr-hist')).toHaveCount(0) // the window row does not repeat the arrows
    const panel = await still(ntp(page)), face = await rect(ntp(page).locator('.ntp-face')), search = await rect(ntp(page).getByTestId('omnibox'))
    expect(search.height).toBe(48)
    expect(search.width).toBeLessThanOrEqual(600.5)
    expect(face.y + face.height).toBeLessThanOrEqual(search.y)
    expect(Math.abs(search.x + search.width / 2 - (panel.x + panel.width / 2))).toBeLessThanOrEqual(8) // centred (a scrollbar takes a few px)
    await expect(ntp(page).locator('.ntp-sec[data-id="shortcuts"] .ntp-tilewrap')).toHaveCount(NAMES.length + 1) // and Add shortcut after them
    const ico = await rect(tile(page, 'Alpha').locator('.ntp-tile-ico'))
    expect([ico.width, ico.height]).toEqual([48, 48])
    expect(parseFloat(await tile(page, 'Alpha').locator('.ntp-tile-ico').evaluate((e) => getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(24)
    for (const t of await ntp(page).locator('.ntp-tilewrap').all()) { const b = await rect(t); expect(b.x).toBeGreaterThanOrEqual(panel.x - 1); expect(b.x + b.width).toBeLessThanOrEqual(panel.x + panel.width + 1) }
    await expect(ntp(page).locator('.ntp-sec[data-id="computer"] .ntp-tile-t', { hasText: /^Library$/ })).toBeVisible()
    await expect(ntp(page).getByTestId('ntp-add-shortcut')).toBeVisible()
    await expect(ntp(page).getByTestId('ntp-customize')).toBeInViewport()
    await expect(ntp(page).locator('[aria-selected="true"]')).toHaveCount(0)
    await page.screenshot({ path: shotPath('feat-chrome-newtab', `${size.width}-${layout}-${theme}.png`) })
  }
  await openNewTab(page)
  await setLayout(page, 'split')
  await expect(box(page)).toBeVisible()
})

test('shortcuts: add (only a web address), edit, remove with Undo, and they survive a reload', async ({ page }) => {
  await seedShortcuts(page, ['Alpha'])
  await openNewTab(page)
  await ntp(page).getByTestId('ntp-add-shortcut').click()
  const add = page.getByRole('dialog', { name: 'Add shortcut' })
  const done = add.getByRole('button', { name: 'Done' })
  await expect(add.getByLabel('Name')).toBeFocused()
  await expect(done).toBeDisabled()
  await add.getByLabel('Name').fill('Mine')
  for (const bad of ['how to cook', 'javascript:alert(1)', 'file:///etc/passwd']) {
    await add.getByLabel('URL').fill(bad)
    await expect(done).toBeDisabled()
    await expect(add.getByRole('alert')).toBeVisible()
  }
  await add.getByLabel('URL').fill(`${base}/mine`)
  await add.getByLabel('URL').press('Enter')
  await expect(add).toHaveCount(0)
  await expect(tile(page, 'Mine')).toBeVisible()

  const menu = async (name: string, item: string) => {
    await tile(page, name).hover()
    await tile(page, name).getByRole('button', { name: `More actions for ${name}` }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }
  await menu('Mine', 'Edit shortcut')
  const edit = page.getByRole('dialog', { name: 'Edit shortcut' })
  await expect(edit.getByLabel('Name')).toHaveValue('Mine')
  await expect(edit.getByLabel('URL')).toHaveValue(`${base}/mine`)
  await edit.getByLabel('Name').fill('Renamed')
  await edit.getByRole('button', { name: 'Done' }).click()
  await expect(tile(page, 'Renamed')).toBeVisible()
  await expect(tile(page, 'Mine')).toHaveCount(0)

  await menu('Renamed', 'Remove')
  await expect(tile(page, 'Renamed')).toHaveCount(0)
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect(tile(page, 'Renamed')).toBeVisible()
  await menu('Alpha', 'Remove')
  await expect(tile(page, 'Alpha')).toHaveCount(0)

  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  await expect(tile(page, 'Renamed')).toBeVisible()
  await expect(tile(page, 'Alpha')).toHaveCount(0)
})

test('keyboard: arrows go by place, Enter with nothing chosen stays, Tab leaves only an empty box, a letter goes back to it', async ({ page }) => {
  await seedShortcuts(page)
  await openNewTab(page)
  await expect(box(page)).toBeFocused()
  const chosen = ntp(page).locator('[role="option"][aria-selected="true"]')
  const tabs = page.locator('.top-rail .bs-tab')
  const n = await tabs.count()

  await expect(chosen).toHaveCount(0)
  await box(page).press('Enter')
  await expect(ntp(page)).toBeVisible()
  await expect(tabs).toHaveCount(n)
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(0)

  await box(page).press('ArrowDown')
  await expect(chosen).toHaveText('Alpha')
  await expect(box(page)).toHaveAttribute('aria-activedescendant', (await chosen.getAttribute('id'))!)
  await box(page).press('ArrowRight')
  await expect(chosen).toHaveText('Bravo')
  const from = await rect(chosen)
  await box(page).press('ArrowDown')
  await expect(chosen).not.toHaveText('Bravo')
  const to = await rect(chosen)
  expect(to.y).toBeGreaterThan(from.y + from.height / 2) // the next line, not the next in order
  expect(Math.abs(to.x - from.x)).toBeLessThanOrEqual(from.width)
  await box(page).press('ArrowUp')
  expect(Math.abs((await rect(chosen)).y - from.y)).toBeLessThanOrEqual(1)
  await box(page).press('ArrowUp')
  await expect(chosen).toHaveCount(0) // back in the box
  await expect(box(page)).toBeFocused()

  // Typing: Tab stays in the box (it jumps groups there)
  await box(page).pressSequentially('al')
  await box(page).press('Tab')
  await expect(box(page)).toBeFocused()
  await box(page).press('Escape')
  await expect(box(page)).toHaveValue('')

  // Empty: Tab is the browser's own; a letter typed on a tile goes to the box
  await box(page).press('Tab')
  await expect(box(page)).not.toBeFocused()
  const alpha = tile(page, 'Alpha').getByRole('option')
  await alpha.focus()
  await alpha.press('ArrowRight')
  await expect(tile(page, 'Bravo').getByRole('option')).toBeFocused()
  await page.keyboard.press('q')
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveValue(/^q/)
  await box(page).press('Escape')

  // Enter on a focused tile opens it
  await tile(page, 'Charlie').getByRole('option').focus()
  await page.keyboard.press('Enter')
  await expect(toolbar(page).getByTestId('omnibox')).toContainText('127.0.0.1')
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"].on')).toContainText('charlie')
})

test('the typed list covers the page without moving the box, and the page behind is inert', async ({ page }) => {
  await seedShortcuts(page)
  await openNewTab(page)
  const pill = ntp(page).getByTestId('omnibox')
  const was = await still(pill), alphaWas = await rect(tile(page, 'Alpha'))
  await box(page).pressSequentially('terminal')
  const drop = ntp(page).locator('.ab-drop')
  await expect(drop).toBeVisible()
  expect(await rect(pill)).toEqual(was)
  const d = await rect(drop)
  expect(Math.abs(d.x - was.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(d.width - was.width)).toBeLessThanOrEqual(1)
  expect(d.y + d.height).toBeGreaterThan(was.y + was.height)
  expect(await drop.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 12)) })).toBe(true) // painted over the page, not under it
  const behind = ntp(page).locator('.ntp-sections')
  await expect(behind).toHaveAttribute('inert', '')
  await expect(behind).toHaveAttribute('aria-hidden', 'true')
  await expect(behind.locator('[role="option"], [id]')).toHaveCount(0)
  expect(await rect(behind.locator('.ntp-tilewrap').first())).toEqual(alphaWas)
  await expect(drop.locator('[role="option"]').first()).toHaveAttribute('aria-selected', 'true')
  await expect(drop.locator('.ntp-head h3', { hasText: /^Go$/ })).toHaveCount(0)
  await box(page).press('Escape')
  await expect(drop).toHaveCount(0)
  await expect(behind).not.toHaveAttribute('inert', '')
})

test('Enter in the same breath as the typing still goes there', async ({ page }) => {
  await openNewTab(page)
  await expect(box(page)).toBeFocused()
  // Both events in one task, so no effect can run between them: a paste and Enter, or a fast typist on a busy machine.
  await box(page).evaluate((el: HTMLInputElement, url) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, url)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  }, `${base}/at-once`)
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('at-once')
  await expect(ntp(page)).toHaveCount(0)
})

test('Customize: each part switches off, stays off after a reload, and a removed site can be restored', async ({ env, page }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const main = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; isMain?: boolean }[]).find((a) => a.isMain)!
  expect((await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: main.id, name: 'ntp-card.md', text: '# card' }) })).ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  const library = ntp(page).locator('.ntp-sec[data-id="library"]')
  await expect(library).toBeVisible()
  const item = (name: string) => page.getByRole('menuitemcheckbox', { name })
  await ntp(page).getByTestId('ntp-customize').click()
  for (const n of ['Most visited sites', 'Running now', 'Favorites', 'Library', 'Local servers']) await expect(item(n)).toHaveAttribute('aria-checked', 'true')
  await item('Library').click()
  await expect(item('Library')).toHaveAttribute('aria-checked', 'false') // the menu stays open
  await item('Most visited sites').click()
  await expect(library).toHaveCount(0)
  await expect(ntp(page).locator('.ntp-sec[data-id="computer"] .ntp-tile-t', { hasText: /^Library$/ })).toBeVisible() // the way into the Library stays
  await page.keyboard.press('Escape')

  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  await expect(library).toHaveCount(0)
  await ntp(page).getByTestId('ntp-customize').click()
  await expect(item('Library')).toHaveAttribute('aria-checked', 'false')
  await expect(item('Most visited sites')).toHaveAttribute('aria-checked', 'false')
  await expect(item('Favorites')).toHaveAttribute('aria-checked', 'true')
  await item('Library').click()
  await expect(library).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Restore removed sites' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.evaluate(() => localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: [], hidden: ['k'], off: [] })))
  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  await ntp(page).getByTestId('ntp-customize').click()
  await page.getByRole('menuitem', { name: 'Restore removed sites' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('boathouse.ntp')!).hidden)).toEqual([])
})

test('the toolbar address opens in this tab, Back returns to the tab before, and the strip joins the panel', async ({ page }) => {
  await openNewTab(page)
  await setLayout(page, 'split')
  if (process.platform === 'linux') await expect(page.locator('.win-ctl')).toBeVisible() // the window buttons take the row's right end
  await gotoUrl(page, `${base}/first`)
  const web = page.locator('.top-rail .bs-tab[data-kind="web"]')
  await expect(web).toHaveCount(1)
  await openNewTab(page)
  const tabs = page.locator('.top-rail .bs-tab')
  const n = await tabs.count()
  await toolbar(page).getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('first')
  await expect(ntp(page)).toBeHidden()

  await openNewTab(page)
  const field = toolbar(page).getByTestId('omnibox').getByRole('textbox').or(toolbar(page).getByTestId('omnibox').getByRole('combobox'))
  await field.click(); await field.fill(`${base}/second`); await field.press('Enter')
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('second')
  await expect(web).toHaveCount(2)
  await expect(tabs).toHaveCount(n) // the New tab became the page

  const edges = () => page.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const stage = r('aside.stage'), first = r('.top-rail .bs-tab'), on = r('.top-rail .bs-tab.on')
    return { left: first.left - stage.left, foot: on.bottom - stage.top, height: on.height }
  })
  await expect.poll(async () => Math.abs((await edges()).left), { message: 'the strip starts where the panel does' }).toBeLessThanOrEqual(1)
  await expect.poll(async () => Math.abs((await edges()).foot), { message: 'the front tab meets the panel' }).toBeLessThanOrEqual(1)
  await expect.poll(async () => (await edges()).height).toBe(35)
  expect(await page.locator('.top-rail .bs-tab.on').evaluate((el) => getComputedStyle(el).borderBottomLeftRadius)).toBe('0px')
})

test('the ⋯ menu is in Chrome\'s order and the zoom row changes the percent while it stays open', async ({ page }) => {
  await openNewTab(page)
  const top = () => page.locator('.ui-menu').first().locator(':scope .ui-menu-list').first().evaluate((list) => Array.from(list.children).map((c) => c.getAttribute('role') === 'separator' ? '-' : c.getAttribute('role') === 'group' ? c.getAttribute('aria-label') : c.querySelector('.ui-menu-label')?.textContent ?? c.textContent))
  const more = () => toolbar(page).getByRole('button', { name: 'More', exact: true })
  await more().click()
  expect(await top()).toEqual(['New tab', 'New window', 'New private window', '-', 'History', 'Downloads', 'Bookmarks', '-', 'Settings'])
  await page.keyboard.press('Escape')

  await gotoUrl(page, `${base}/menu`)
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('menu')
  await more().click()
  expect(await top()).toEqual(['New tab', 'New window', 'New private window', '-', 'Passwords and sign-ins', 'History', 'Downloads', 'Bookmarks', '-', 'Zoom', '-', 'Print…', 'Find in page', 'Open in Chrome', 'Save and share', 'More tools', '-', 'Settings'])
  const zoom = page.getByRole('group', { name: 'Zoom' })
  const percent = zoom.getByRole('menuitem', { name: 'Actual size' })
  await expect(percent).toHaveText('100%')
  await zoom.getByRole('menuitem', { name: 'Zoom in' }).click()
  await expect(percent).toHaveText('110%')
  await zoom.getByRole('menuitem', { name: 'Zoom out' }).click()
  await expect(percent).toHaveText('100%')
  await zoom.getByRole('menuitem', { name: 'Zoom out' }).click()
  await expect(percent).toHaveText('90%')
  await percent.click()
  await expect(percent).toHaveText('100%')

  const sub = async (name: string, items: string[]) => {
    await page.getByRole('menuitem', { name, exact: true }).click()
    const m = page.getByRole('menu', { name, exact: true })
    for (const i of items) await expect(m.getByRole(i === 'Device toolbar' ? 'menuitemcheckbox' : 'menuitem', { name: new RegExp(`^${i}`) })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await sub('Passwords and sign-ins', ['Import sign-ins…'])
  await sub('Save and share', ['Copy link', 'Save page as…', 'Save as PDF…', 'Capture screenshot', 'Record screen'])
  await sub('More tools', ['Device toolbar', 'Appearance', 'Hard reload', 'Clear cache', 'Clear cookies and site data', 'View page source', 'Inspect'])
})
