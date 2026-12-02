import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures'

// The shared primitives (renderer/src/ui) mounted on the dev `#primitives` gallery. Keyboard paths, ARIA, and computed styles against the Components sheet
// (design-review-1115 decisions.md): control radius 8, buttons 32/28, focus = one 2px outline, menus r16 / padding 8 / 32px rows, dialogs r16 / padding 24 / 400-520-720.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/ui-primitives'

const css = (l: Locator, props: string[]) => l.evaluate((el, ps) => { const s = getComputedStyle(el); return Object.fromEntries(ps.map((p) => [p, (s as unknown as Record<string, string>)[p]])) }, props)
const focusByKeyboard = async (page: Page, l: Locator) => { await page.keyboard.press('Shift'); await l.focus() } // a key event first, so :focus-visible applies to the programmatic focus
const vpSize = (page: Page) => page.evaluate(() => ({ width: innerWidth, height: innerHeight })) // Electron windows have no Playwright viewport
const active = (page: Page) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a ? (a.getAttribute('aria-label') ?? a.textContent?.trim().slice(0, 40) ?? a.tagName) : null })

test.beforeEach(async ({ page }, info) => {
  await page.evaluate(() => { location.hash = '#primitives' })
  await page.reload()
  await expect(page.locator('#prim')).toBeVisible()
  info.annotations.push({ type: 'project', description: info.project.name })
})
test.afterEach(async ({ page }) => { await page.evaluate(() => { location.hash = '' }); await page.reload() }) // the window is shared with later specs

test('buttons: heights, radius, icon-only square, focus ring, loading and disabled behaviour', async ({ page }) => {
  const row = page.getByTestId('p-buttons')
  const primary = row.getByRole('button', { name: 'Approve' }).first()
  expect(await css(primary, ['height', 'borderRadius'])).toEqual({ height: '32px', borderRadius: '8px' })
  expect(await css(row.getByRole('button', { name: 'Approve' }).nth(1), ['height'])).toEqual({ height: '28px' })
  const icon = page.getByTestId('p-icon-btn')
  expect(await css(icon, ['width', 'height'])).toEqual({ width: '32px', height: '32px' })
  await expect(icon).toHaveAttribute('aria-label', 'Rename')
  await focusByKeyboard(page, primary)
  expect(await css(primary, ['outlineStyle', 'outlineWidth', 'outlineOffset', 'boxShadow'])).toEqual({ outlineStyle: 'solid', outlineWidth: '2px', outlineOffset: '2px', boxShadow: 'none' })
  const busy = row.getByRole('button', { name: 'Saving' })
  await expect(busy).toHaveAttribute('aria-busy', 'true')
  await busy.focus(); await expect(busy).toBeFocused() // busy stays focusable
  await expect(row.getByRole('button', { name: 'Disabled' })).toBeDisabled()
  const d = await css(row.getByRole('button', { name: 'Disabled' }), ['opacity'])
  expect(d.opacity).toBe('1') // disabled is a flat fill, never opacity
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-buttons.png` })
})

test('tooltip: keyboard focus shows it at once with aria-describedby, Escape hides, hover waits, click never shows', async ({ page }) => {
  const b = page.getByTestId('p-tip-btn')
  const tip = page.getByRole('tooltip')
  // Electron fires synthetic pointermoves after layout, and the tip hides on any pointermove off its anchor: read everything in one in-page step right after the focus, not across round trips.
  await expect.poll(() => page.keyboard.press('Shift').then(() => page.evaluate(async () => {
    (document.querySelector('[data-testid=p-toast]') as HTMLElement).focus()
    const btn = document.querySelector('[data-testid=p-tip-btn]') as HTMLElement
    btn.focus()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    const t = document.querySelector('[role=tooltip]')
    if (!t) return null
    const s = getComputedStyle(t)
    return { described: btn.getAttribute('aria-describedby') === t.id, borderRadius: s.borderRadius, paddingTop: s.paddingTop, paddingLeft: s.paddingLeft, fontSize: s.fontSize }
  })), { timeout: 15_000 }).toEqual({ described: true, borderRadius: '8px', paddingTop: '4px', paddingLeft: '8px', fontSize: '12px' })
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-tooltip.png` })
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await page.getByTestId('p-toast').focus() // move away, then try pointer
  await page.mouse.move(2, 2) // away first: hovering an element the pointer already rests on fires no pointerenter
  await b.hover()
  await expect(tip).toHaveCount(0) // 400 ms delay
  await expect(async () => { // under load a stray pointermove can hide the tip once: leave and enter again
    if (!(await tip.count())) { await page.mouse.move(2, 2); await b.hover() }
    await expect(tip).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 15_000 })
  await b.click()
  await expect(tip).toHaveCount(0)
})

test('menu: arrows wrap, Home/End, typeahead, submenu with Right and Left, Escape returns focus to the trigger', async ({ page }) => {
  const trigger = page.getByTestId('p-menu-btn')
  await focusByKeyboard(page, trigger)
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu', { name: 'Actions' })
  await expect(menu).toBeVisible()
  expect(await css(menu, ['borderRadius', 'paddingTop', 'minWidth'])).toEqual({ borderRadius: '16px', paddingTop: '8px', minWidth: '208px' })
  const item = menu.getByRole('menuitem', { name: 'Rename' })
  expect(await css(item, ['height', 'borderRadius'])).toEqual({ height: '32px', borderRadius: '8px' })
  await expect(item).toBeFocused() // keyboard open focuses the first item
  expect(await css(item, ['outlineWidth', 'outlineOffset'])).toEqual({ outlineWidth: '2px', outlineOffset: '-2px' }) // inset ring
  await page.keyboard.press('ArrowUp')
  expect(await active(page)).toBe('Delete') // wraps; the disabled Export would be skipped going down
  await page.keyboard.press('Home'); expect(await active(page)).toContain('Rename')
  await page.keyboard.press('End'); expect(await active(page)).toBe('Delete')
  await page.keyboard.press('ArrowUp') // Pinned: the disabled Export is skipped
  expect(await active(page)).toContain('Pinned')
  await page.keyboard.press('Home')
  await page.keyboard.type('d')
  expect(await active(page)).toContain('Duplicate') // typeahead: next label starting with d
  await page.keyboard.press('ArrowDown') // Move to
  expect(await active(page)).toContain('Move to')
  await page.keyboard.press('ArrowRight')
  const sub = page.getByRole('menu', { name: 'Move to' })
  await expect(sub).toBeVisible()
  await expect(sub.getByRole('menuitem', { name: 'Pebble' })).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-menu-submenu.png` })
  await page.keyboard.press('Escape') // closes only the submenu
  await expect(sub).toHaveCount(0); await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Move to' })).toBeFocused()
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft')
  await expect(sub).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click(); await menu.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(page.getByTestId('p-last')).toHaveText('Rename')
  await expect(page.getByRole('menu', { name: 'Actions' })).toHaveCount(0) // selecting closes
})

test('context menu opens at the pointer inside the window, Tab and an outside press close it', async ({ page }) => {
  await page.getByTestId('p-ctx-area').click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await expect(menu).toBeVisible()
  const b = (await menu.boundingBox())!, vp = await vpSize(page)
  expect(b.x).toBeGreaterThanOrEqual(8); expect(b.y + b.height).toBeLessThanOrEqual(vp.height - 8 + 1)
  await page.mouse.click(2, 2)
  await expect(menu).toHaveCount(0)
  await page.getByTestId('p-menutrigger').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menu', { name: 'More' })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('menu', { name: 'More' })).toHaveCount(0)
})

test('popover flips and shifts to stay inside the viewport', async ({ page }) => {
  const btn = page.getByTestId('p-pop-btn')
  await btn.click()
  const pop = page.getByRole('dialog', { name: 'Filters' })
  await expect(pop).toBeVisible()
  const vp = await vpSize(page)
  const b = (await pop.boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(8); expect(b.y).toBeGreaterThanOrEqual(8); expect(b.x + b.width).toBeLessThanOrEqual(vp.width - 8 + 1); expect(b.y + b.height).toBeLessThanOrEqual(vp.height - 8 + 1)
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
})

test('PopoverTrigger: opens on click, aria-expanded follows, Escape closes and returns focus, the content can close it', async ({ page }) => {
  const t = page.getByTestId('p-poptrigger')
  await expect(t).toHaveAttribute('aria-expanded', 'false')
  await t.click()
  const pop = page.getByRole('dialog', { name: 'History' })
  await expect(pop).toBeVisible()
  await expect(t).toHaveAttribute('aria-expanded', 'true')
  await expect(t).toHaveAttribute('aria-controls', (await pop.getAttribute('id'))!)
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(t).toBeFocused()
  await t.click()
  await pop.getByRole('button', { name: 'Close history' }).click()
  await expect(pop).toHaveCount(0)
})

test('dialog: widths 400/520/720, radius 16, padding 24, focus trapped, background inert, scroll locked, Escape closes and returns focus', async ({ page }) => {
  for (const [size, w] of [['sm', 400], ['md', 520], ['lg', 720]] as const) {
    const opener = page.getByTestId(`p-dlg-${size}`)
    await opener.focus(); await page.keyboard.press('Enter')
    const dlg = page.getByRole('dialog', { name: 'Delete this chat?' })
    await expect(dlg).toBeVisible()
    const vp = await vpSize(page)
    const s = await css(dlg, ['width', 'borderRadius', 'paddingTop', 'paddingLeft'])
    expect(s).toEqual({ width: `${Math.min(w, vp.width - 32)}px`, borderRadius: '16px', paddingTop: '24px', paddingLeft: '24px' })
    await expect(dlg).toHaveAttribute('aria-modal', 'true')
    await expect(dlg.getByRole('button', { name: 'Close' })).not.toBeFocused() // initial focus is the first field, never the header Close
    await expect(dlg.getByRole('combobox', { name: 'Inside dialog' })).toBeFocused()
    if (size === 'md') {
      expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden') // inline: the app's own CSS already sets body overflow hidden
      expect(await page.locator('#root').evaluate((el) => el.hasAttribute('inert'))).toBe(true)
      for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true) }
      for (let i = 0; i < 9; i++) { await page.keyboard.press('Shift+Tab'); expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true) }
      await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-dialog.png` })
      // a Select inside the dialog: Escape closes the list first, the dialog second
      const sel = dlg.getByRole('combobox', { name: 'Inside dialog' })
      await sel.focus(); await page.keyboard.press('Enter')
      await expect(page.getByRole('listbox')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('listbox')).toHaveCount(0); await expect(dlg).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
    await expect(opener).toBeFocused()
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
    expect(await page.locator('#root').evaluate((el) => el.hasAttribute('inert'))).toBe(false)
  }
  await page.getByTestId('p-dlg-sm').click()
  await page.mouse.click(4, 4) // the dim area
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('askConfirm: focus lands on the safe action (Cancel when destructive, the confirm button otherwise), not on Close', async ({ page }) => {
  await page.getByTestId('p-confirm-danger').click()
  const dlg = page.getByRole('alertdialog', { name: 'Delete this chat?' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused()
  expect(await css(dlg.getByRole('button', { name: 'Delete' }), ['height', 'borderRadius'])).toEqual({ height: '32px', borderRadius: '8px' })
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-confirm-danger.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('p-last')).toHaveText('cancelled')
  await page.getByTestId('p-confirm').click()
  const plain = page.getByRole('dialog', { name: 'Send this reply?' })
  await expect(plain.getByRole('button', { name: 'Send' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('p-last')).toHaveText('confirmed')
  await expect(plain).toHaveCount(0)
})

test('bare dialog: no header, the caller class draws the panel, focus goes to the field, Escape closes and returns focus', async ({ page }) => {
  const opener = page.getByTestId('p-dlg-bare')
  await opener.focus(); await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Command palette' })
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('.ui-dialog-head')).toHaveCount(0)
  await expect(dlg.getByRole('textbox', { name: 'Search' })).toBeFocused()
  expect(await page.locator('#root').evaluate((el) => el.hasAttribute('inert'))).toBe(true)
  expect(await dlg.evaluate((e) => e.classList.contains('palette') && !e.classList.contains('ui-dialog'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('tabs: tablist, one tab stop, arrows and Home/End select, disabled skipped, underline on the selected tab', async ({ page }) => {
  const list = page.getByRole('tablist', { name: 'Gallery tabs' })
  expect(await list.getByRole('tab').first().evaluate((e) => getComputedStyle(e).height)).toBe('32px')
  expect(await list.locator('[tabindex="0"]').count()).toBe(1)
  const one = list.getByRole('tab', { name: 'One' })
  await focusByKeyboard(page, one)
  expect(await one.evaluate((e) => getComputedStyle(e).outlineWidth)).toBe('2px')
  await page.keyboard.press('ArrowRight')
  await expect(list.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('p-tab')).toHaveText('two')
  await page.keyboard.press('ArrowRight') // Three is disabled
  await expect(list.getByRole('tab', { name: 'Four' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight') // wraps to One
  await expect(one).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('End'); await expect(page.getByTestId('p-tab')).toHaveText('four')
  await page.keyboard.press('Home'); await expect(page.getByTestId('p-tab')).toHaveText('one')
  await expect(one).toHaveAttribute('aria-controls', 'p-panel')
})

test('select option groups: headings, flat keyboard order, grouped roles', async ({ page }) => {
  const sel = page.getByRole('combobox', { name: 'Grouped' })
  await sel.focus(); await page.keyboard.press('Enter')
  const list = page.getByRole('listbox')
  await expect(list.getByRole('group', { name: 'Bots' }).getByRole('option')).toHaveText(['Pebble', 'Kite'])
  await expect(list.getByRole('group', { name: 'Crews' }).getByRole('option')).toHaveText(['Rowers'])
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown') // Pebble -> Kite -> Rowers
  await page.keyboard.press('Enter')
  await expect(sel).toContainText('Rowers')
})

test('segmented: radiogroup, one tab stop, arrows move and select, disabled skipped, 32/24 sizes, icons when narrow', async ({ page }) => {
  const g = page.getByRole('radiogroup', { name: 'View', exact: true })
  expect(await css(g, ['height', 'borderRadius', 'paddingTop'])).toEqual({ height: '32px', borderRadius: '8px', paddingTop: '4px' })
  const chat = g.getByRole('radio', { name: 'Chat' })
  expect(await css(chat, ['height', 'borderRadius'])).toEqual({ height: '24px', borderRadius: '4px' })
  expect(await g.locator('[tabindex="0"]').count()).toBe(1)
  await focusByKeyboard(page, chat)
  expect(await css(chat, ['outlineWidth', 'outlineOffset'])).toEqual({ outlineWidth: '2px', outlineOffset: '2px' })
  await page.keyboard.press('ArrowRight')
  await expect(g.getByRole('radio', { name: 'Plan' })).toBeChecked()
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight') // Library is disabled: wraps to Chat
  await expect(chat).toBeChecked()
  await page.keyboard.press('ArrowLeft'); await expect(g.getByRole('radio', { name: 'Files' })).toBeChecked() // wraps back, skipping Library
  await page.keyboard.press('Home'); await expect(chat).toBeChecked()
  await page.keyboard.press('End'); await expect(g.getByRole('radio', { name: 'Files' })).toBeChecked()
  await expect(page.getByTestId('p-seg')).toHaveText('files')
  const narrow = page.getByRole('radiogroup', { name: 'View narrow' })
  await expect(narrow).toHaveClass(/icons/)
  const item = (await narrow.getByRole('radio').first().boundingBox())!
  expect(item.width).toBe(32); expect(item.height).toBe(24) // 24px hit target or more
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-segmented.png` })
})

test('checkbox, switch, radio: 24px hit targets, native keys, roles', async ({ page }) => {
  const cb = page.getByRole('checkbox', { name: 'Select all' })
  const hit = (await cb.locator('xpath=..').boundingBox())!
  expect(hit.width).toBeGreaterThanOrEqual(24); expect(hit.height).toBeGreaterThanOrEqual(24)
  const inp = (await cb.boundingBox())!
  expect(inp.width).toBeGreaterThanOrEqual(24)
  expect(await css(page.locator('.ui-row', { hasText: 'Select all' }), ['flexDirection', 'minHeight'])).toEqual({ flexDirection: 'row', minHeight: '32px' }) // not the global column label
  expect(await css(cb, ['backgroundColor', 'borderTopWidth'])).toEqual({ backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px' }) // the drawn box is the sibling, not the input
  expect(await cb.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true) // the gallery marks it mixed while the switch is on and the box is off
  const box = page.locator('.ui-row', { hasText: 'Select all' }).locator('.ui-box')
  expect(await css(box, ['width', 'height', 'borderRadius'])).toEqual({ width: '16px', height: '16px', borderRadius: '4px' })
  await focusByKeyboard(page, cb)
  expect(await css(box, ['outlineWidth', 'outlineOffset'])).toEqual({ outlineWidth: '2px', outlineOffset: '2px' })
  await page.keyboard.press('Space')
  await expect(cb).toBeChecked()
  const sw = page.getByRole('switch', { name: 'Notifications' })
  await expect(sw).toBeChecked()
  const track = page.locator('.ui-track').first()
  expect(await css(track, ['width', 'height', 'borderRadius'])).toEqual({ width: '32px', height: '20px', borderRadius: '999px' })
  const swHit = (await sw.boundingBox())!
  expect(swHit.width).toBe(32); expect(swHit.height).toBeGreaterThanOrEqual(24)
  await sw.focus(); await page.keyboard.press('Space')
  await expect(sw).not.toBeChecked()
  const radios = page.getByRole('radiogroup', { name: 'Sync' })
  await radios.getByRole('radio', { name: 'Automatic' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(radios.getByRole('radio', { name: 'Manual' })).toBeChecked() // the browser's own radio-group keys
  expect(await css(page.locator('.ui-row', { hasText: 'Manual' }), ['minHeight'])).toEqual({ minHeight: '32px' })
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-selection.png` })
})

test('select and combobox: listbox semantics, keys, filtering, Unknown (value)', async ({ page }) => {
  const sel = page.getByRole('combobox', { name: 'Model' })
  expect(await css(sel, ['height', 'borderRadius'])).toEqual({ height: '32px', borderRadius: '8px' })
  await sel.focus(); await page.keyboard.press('ArrowDown')
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  await expect(sel).toHaveAttribute('aria-expanded', 'true')
  await expect(sel).toHaveAttribute('aria-controls', (await list.getAttribute('id'))!)
  expect(await list.getByRole('option').count()).toBe(3)
  expect(await css(list.getByRole('option').first(), ['height', 'borderRadius'])).toEqual({ height: '32px', borderRadius: '8px' })
  await expect(sel).toHaveAttribute('aria-activedescendant', /-o0$/) // Balanced is selected
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('End')
  await expect(sel).toHaveAttribute('aria-activedescendant', /-o2$/)
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(sel).toContainText('Deep')
  await expect(sel).toBeFocused()
  await page.keyboard.type('f') // closed: typing changes the value like a native select
  await expect(sel).toContainText('Fast')
  const combo = page.getByRole('combobox', { name: 'Timezone' })
  expect(await css(combo, ['height', 'borderRadius', 'boxShadow'])).toEqual({ height: '32px', borderRadius: '8px', boxShadow: 'none' })
  await combo.click()
  await combo.fill('ro')
  await expect(page.getByRole('option')).toHaveText(['Rome'])
  await combo.fill('zzz')
  await expect(page.getByRole('option')).toHaveText(['No match'])
  await combo.fill('par')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('p-pick')).toContainText('|Paris')
  await expect(page.getByRole('combobox', { name: 'Stored' })).toHaveValue('Unknown (gpt-4o-old)')
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-select.png` })
})

test('full gallery screenshot', async ({ page }) => {
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-gallery.png` })
})
