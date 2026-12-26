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

const ntp = (page: Page) => page.getByTestId('newtab')
const box = (page: Page) => ntp(page).getByRole('combobox')
/** Three notes in the main Bot's Library: the first line of previews. */
const seedNotes = async (page: Page, env: { url: string; token: string }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const main = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; isMain?: boolean }[]).find((a) => a.isMain)!
  for (const n of ['one', 'two', 'three']) expect((await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: main.id, name: `chrome-${n}-${Date.now()}.md`, text: `# ${n}` }) })).ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${main.id}"]`).click()
}
const rect = async (l: Locator) => (await l.boundingBox())!
/** The box once it has stopped moving (the Stage slides in). */
const still = async (l: Locator) => {
  let was = await rect(l), n = 0 // still three times running: the Stage's slide in can start late on a busy machine
  await expect.poll(async () => { const now = await rect(l); n = JSON.stringify(now) === JSON.stringify(was) ? n + 1 : 0; was = now; return n >= 3 }, { intervals: [250], timeout: 15_000 }).toBe(true)
  return was
}
const toolbar = (page: Page) => page.locator('.stage-item:not(.kept) .wtb')

test('the New tab is laid out in split and full: the toolbar holds the only box, the face is centred under it', async ({ page, theme, size }) => {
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
    expect(search.y - panel.y).toBeLessThan(20) // in the toolbar's row
    expect(face.y).toBeGreaterThan(search.y + search.height)
    expect(Math.abs(face.x + face.width / 2 - (panel.x + panel.width / 2))).toBeLessThanOrEqual(8) // centred (a scrollbar takes a few px)
    await expect(ntp(page).locator('.ntp-tile-t', { hasText: /^(Coding|Terminal|Library|Add shortcut)$/ })).toHaveCount(0)
    await expect(ntp(page).locator('[data-id="shortcuts"]')).toHaveCount(0)
    await expect(ntp(page).getByTestId('ntp-customize')).toBeAttached() // after the page's content, over none of it
    await expect(ntp(page).locator('[aria-selected="true"]')).toHaveCount(0)
    await page.screenshot({ path: shotPath('feat-chrome-newtab', `${size.width}-${layout}-${theme}.png`) })
  }
  await openNewTab(page)
  await setLayout(page, 'split')
  await expect(box(page)).toBeVisible()
})

test('keyboard: arrows go by place, Enter with nothing chosen stays, Tab leaves only an empty box, a letter goes back to it', async ({ page, env }) => {
  await seedNotes(page, env)
  await openNewTab(page)
  await expect(box(page)).toBeFocused()
  const chosen = ntp(page).locator('[role="option"][aria-selected="true"]'), notes = ntp(page).getByTestId('ntp-library-item')
  const tabs = page.locator('.top-rail .bs-tab')
  const n = await tabs.count()
  await expect(notes.nth(2)).toBeVisible()

  await expect(chosen).toHaveCount(0)
  await box(page).press('Enter')
  await expect(ntp(page)).toBeVisible()
  await expect(tabs).toHaveCount(n)
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(0)

  // Down to the previews, along the line, and back up to the box.
  for (let i = 0; i < 12 && !(await notes.and(chosen).count()); i++) await box(page).press('ArrowDown')
  await expect(notes.and(chosen)).toHaveCount(1)
  await expect(box(page)).toHaveAttribute('aria-activedescendant', (await chosen.getAttribute('id'))!)
  while (await notes.first().getAttribute('aria-selected') !== 'true') await box(page).press('ArrowLeft')
  const from = await rect(chosen)
  await box(page).press('ArrowRight')
  await expect(notes.nth(1)).toHaveAttribute('aria-selected', 'true')
  expect(Math.abs((await rect(chosen)).y - from.y)).toBeLessThanOrEqual(1)
  for (let i = 0; i < 12 && await chosen.count(); i++) await box(page).press('ArrowUp')
  await expect(chosen).toHaveCount(0) // back in the box
  await expect(box(page)).toBeFocused()

  // Typing: Tab stays in the box (it jumps groups there)
  await box(page).pressSequentially('ch')
  await box(page).press('Tab')
  await expect(box(page)).toBeFocused()
  await box(page).press('Escape')
  await expect(box(page)).toHaveValue('')

  // Empty: Tab is the browser's own; a letter typed on a preview goes to the box
  await box(page).press('Tab')
  await expect(box(page)).not.toBeFocused()
  await notes.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(notes.nth(1)).toBeFocused()
  await page.keyboard.press('q')
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveValue(/^q/)
  await box(page).press('Escape')

  // Enter on a focused preview opens it
  await notes.first().focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('chrome-')
})

test('the typed list hangs from the toolbar over the page, and the page behind is inert', async ({ page, env }) => {
  await seedNotes(page, env)
  await openNewTab(page)
  const pill = ntp(page).getByTestId('omnibox'), note = ntp(page).getByTestId('ntp-library-item').first()
  await expect(note).toBeVisible()
  const was = await still(pill), noteWas = await rect(note)
  await box(page).pressSequentially('terminal')
  const drop = ntp(page).locator('.ab-drop')
  await expect(drop).toBeVisible()
  expect((await rect(pill)).y).toBe(was.y)
  const d = await still(drop)
  expect(d.y + d.height).toBeGreaterThan(was.y + was.height)
  expect(await drop.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 12)) })).toBe(true) // painted over the page, not under it
  const behind = ntp(page).locator('.ntp-sections')
  await expect(behind).toHaveAttribute('inert', '')
  await expect(behind).toHaveAttribute('aria-hidden', 'true')
  await expect(behind.locator('[role="option"], [id]')).toHaveCount(0)
  expect(await rect(behind.locator('.ntp-item').first())).toEqual(noteWas)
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

test('Customize: each part switches off and stays off after a reload', async ({ env, page }) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const main = (await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; isMain?: boolean }[]).find((a) => a.isMain)!
  expect((await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: main.id, name: 'ntp-card.md', text: '# card' }) })).ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  const library = ntp(page).locator('.ntp-sec[data-id="library"]')
  await expect(library).toBeVisible()
  const item = (name: string) => page.getByRole('menuitemcheckbox', { name })
  await ntp(page).getByTestId('ntp-customize').click()
  for (const n of ['Coding sessions', 'Running now', 'Library', 'Local servers']) await expect(item(n)).toHaveAttribute('aria-checked', 'true')
  await item('Library').click()
  await expect(item('Library')).toHaveAttribute('aria-checked', 'false') // the menu stays open
  await expect(library).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.reload(); await page.locator('.rail').waitFor()
  await openNewTab(page)
  await expect(library).toHaveCount(0)
  await ntp(page).getByTestId('ntp-customize').click()
  await expect(item('Library')).toHaveAttribute('aria-checked', 'false')
  await expect(item('Running now')).toHaveAttribute('aria-checked', 'true')
  await item('Library').click()
  await expect(library).toBeVisible()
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
  const field = box(page)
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
