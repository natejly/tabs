import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { devOn } from '../devMode'
import { openCodingAgents, openSettingsPage, PAGE_LABELS } from '../settingsNav'

// SETTINGS_SHOTS=<dir> adds a screenshot of every page (QA only, never committed).
const shots = process.env.SETTINGS_SHOTS
const PAGES = Object.keys(PAGE_LABELS).filter((id) => id !== 'snapshots' || process.platform === 'darwin') // SnapShots is a Mac page

test('every Settings page: nav, active state, the row style, no horizontal overflow', async ({ page, theme }, info) => {
  test.setTimeout(180_000)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  if (shots) mkdirSync(shots, { recursive: true })
  const narrow = (page.viewportSize()?.width ?? 0) <= 1000
  for (const id of PAGES) {
    await openSettingsPage(page, id)
    await page.locator('.settings-page > .sec').first().waitFor()
    await page.waitForTimeout(250)
    const m = await page.evaluate((label) => {
      const px = (e: Element, p: string) => parseFloat(getComputedStyle(e).getPropertyValue(p))
      const tab = [...document.querySelectorAll('.set-nav [role="tab"]')].find((t) => t.getAttribute('aria-label') === label)
      const sel = document.querySelectorAll('.set-nav [role="tab"][aria-selected="true"]')
      const rows = [...document.querySelectorAll('.settings-page > .sec > .set-row:not(.block)')].filter((r) => (r as HTMLElement).offsetParent)
      const sec = document.querySelector('.settings-page > .sec') as HTMLElement
      const card = document.querySelector('.settings-page > .sec > .sec-title + *:not(.ui-btn)') as HTMLElement | null // (General opens with a button, e.g. Run setup again, not a group)
      const doc = document.scrollingElement!
      const body = document.querySelector('.settings-body') as HTMLElement
      return {
        tabSelected: tab?.getAttribute('aria-selected'), selected: sel.length,
        tabIcon: !!tab?.querySelector('svg'),
        tabH: tab ? tab.getBoundingClientRect().height : 0,
        rows: rows.length,
        rowTitleW: rows.slice(0, 3).map((r) => { const l = r.querySelector('.set-row-label'); return l ? px(l, 'font-weight') : 0 }),
        rowDescSize: rows.map((r) => r.querySelector('.set-row-desc')).filter(Boolean).map((d) => px(d!, 'font-size')),
        sepRows: rows.slice(1).map((r) => Math.max(px(r, 'border-top-width'), px(r.previousElementSibling!, 'border-bottom-width'), getComputedStyle(r, '::before').content !== 'none' ? 1 : 0)),
        cardRadius: card ? px(card, 'border-top-left-radius') : 12, // a page with only titled-card sections has none
        pageOverflowX: doc.scrollWidth > doc.clientWidth + 1,
        bodyOverflowX: body.scrollWidth > body.clientWidth + 1,
        navGap: tab ? px(tab, 'column-gap') : 0, navWeight: tab ? px(tab, 'font-weight') : 0,
        titleInset: px(document.querySelector('.settings-page > .sec > .sec-title') ?? sec, 'padding-left') || 16, // a titled-card section (Get started) has no standalone title
        rowPad: rows.slice(0, 3).map((r) => [px(r, 'padding-top'), px(r, 'padding-left')]),
        pageW: document.querySelector('.settings-page')!.getBoundingClientRect().width,
      }
    }, PAGE_LABELS[id as keyof typeof PAGE_LABELS])
    if (!narrow) {
      expect(m.tabSelected, `${id}: nav tab is selected`).toBe('true')
      expect(m.selected, `${id}: exactly one selected tab`).toBe(1)
      expect(m.tabIcon, `${id}: nav item has an icon`).toBe(true)
    }
    if (!narrow) { expect(m.navGap, `${id}: nav icon-label gap`).toBe(8); expect(m.navWeight, `${id}: active tab is medium`).toBe(500) }
    expect(m.titleInset, `${id}: section title is inset to the row text`).toBe(16)
    for (const r of m.rowPad) expect(r, `${id}: rows pad 12/16`).toEqual([12, 16])
    expect(m.pageOverflowX, `${id}: document overflows horizontally`).toBe(false)
    expect(m.bodyOverflowX, `${id}: settings body overflows horizontally`).toBe(false)
    expect(m.pageW, id).toBeLessThanOrEqual(720)
    // Rows: 14/500 title, 12 muted description, hairline separators between rows, 12px group radius.
    for (const w of m.rowTitleW) expect(w, `${id}: row title weight`).toBe(500)
    for (const s of m.rowDescSize) expect(s, `${id}: row description size`).toBe(12)
    for (const s of m.sepRows) expect(s, `${id}: rows are separated by a 1px rule`).toBe(1)
    expect(m.cardRadius, `${id}: group radius`).toBe(12)
    if (shots) await page.screenshot({ path: join(shots, `${id.replace('/', '-')}-${info.project.name}.png`) })
  }
})

test('Models > Connect: one group, each provider a flat row with no inner border or skeleton', async ({ page }) => {
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await page.locator('.provider-routes > .card').first().waitFor()
  const m = await page.evaluate(() => {
    const px = (e: Element, p: string) => parseFloat(getComputedStyle(e).getPropertyValue(p))
    const group = document.querySelector('.provider-routes')!
    const cards = [...group.querySelectorAll(':scope > .card')]
    return {
      groupPad: [px(group, 'padding-left'), px(group, 'padding-top')],
      n: cards.length,
      rows: cards.map((c) => ({ pad: [px(c, 'padding-top'), px(c, 'padding-left')], border: px(c, 'border-top-width'), radius: px(c, 'border-top-left-radius'), bg: getComputedStyle(c).backgroundColor })),
      skeletons: [...group.querySelectorAll('.skeleton, .skeleton-line')].filter((e) => (e as HTMLElement).offsetParent).length,
      titleRight: cards.map((c) => { const t = c.querySelector(':scope > .row.gap:first-child'); const b = t?.querySelector('.badge'); return t && b ? Math.round(t.getBoundingClientRect().right - b.getBoundingClientRect().right) : null }),
      actions: cards.map((c) => { const r = c.querySelector(':scope > .row.gap:not(:first-child)'); return r && r.querySelector('button') ? Math.round(c.getBoundingClientRect().right - px(c, 'padding-right') - r.getBoundingClientRect().right) : null }),
    }
  })
  expect(m.groupPad, 'the group adds no padding of its own').toEqual([0, 0])
  expect(m.n).toBeGreaterThanOrEqual(4)
  for (const r of m.rows) { expect(r.pad).toEqual([12, 16]); expect(r.border).toBe(0); expect(r.radius).toBe(0); expect(r.bg).toBe('rgba(0, 0, 0, 0)') }
  expect(m.skeletons).toBe(0)
  for (const d of m.titleRight) if (d !== null) expect(d, 'status chip sits at the right edge of the title line').toBeLessThanOrEqual(1)
  for (const d of m.actions) if (d !== null) expect(d, 'action is right-aligned').toBeLessThanOrEqual(1)
})

test('General > Get started: the header is a section title above the group, not a row inside it', async ({ page }) => {
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const m = await page.evaluate(() => {
    const px = (e: Element, p: string) => parseFloat(getComputedStyle(e).getPropertyValue(p))
    const head = document.querySelector('.settings-page > .sec > .sec-head')!
    const first = head.nextElementSibling!
    return { border: px(head, 'border-top-width') + px(head, 'border-bottom-width'), bg: getComputedStyle(head).backgroundColor, padL: px(head, 'padding-left'), radius: px(first, 'border-top-left-radius'), firstTop: px(first, 'border-top-width'), gap: first.getBoundingClientRect().top - head.getBoundingClientRect().bottom }
  })
  expect(m.border).toBe(0)
  expect(m.bg).toBe('rgba(0, 0, 0, 0)')
  expect(m.padL).toBe(16)
  expect(m.radius).toBe(12)
  expect(m.firstTop).toBe(1)
  expect(m.gap).toBe(8)
})

test('no page nests a bordered card or dashed empty box inside a group', async ({ page }) => {
  test.setTimeout(120_000)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  for (const id of PAGES) {
    await openSettingsPage(page, id)
    await page.locator('.settings-page').first().waitFor()
    await page.waitForTimeout(id === 'advanced/tuning' ? 3000 : 300) // the prompt parts load after the page
    const bad = await page.evaluate(() => [...document.querySelectorAll('.settings-page > .sec:not(.app-group) .card, .settings-page > .sec .empty-state')] // .app-group is a grid of cards with no box around it
      .filter((e) => (e as HTMLElement).offsetParent && !e.closest('.u-card, .u-head') && !e.parentElement!.matches('.sec') && // a row that also carries .card is the group's own row
         parseFloat(getComputedStyle(e).borderTopWidth) > 0 && getComputedStyle(e).borderTopStyle !== 'none').map((e) => `${e.tagName}.${e.className}`))
    expect(bad, `${id}: nested bordered boxes`).toEqual([])
  }
})

// Regression guard (#1048 review): flattening a group must never hide a row's control.
const visible = (l: import('@playwright/test').Locator) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && b.width > 0 && b.height > 0 })

test('Models and Coding: Main model, Background model, Default engine and the Connect actions keep their controls', async ({ page }) => {
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  for (const label of ['Main model', 'Background model', 'Default engine']) {
    if (label === 'Default engine') await openCodingAgents(page)
    const row = page.locator('.set-row').filter({ has: page.locator('.set-row-label', { hasText: new RegExp(`^${label}$`) }) })
    const sel = row.locator('select, [role="combobox"]').first()
    await expect(sel, `${label} has a control`).toBeVisible()
    expect(await visible(sel), `${label} control has size`).toBe(true)
    expect((await sel.boundingBox())!.width, `${label} control width`).toBeGreaterThan(80)
  }
  await openSettingsPage(page, 'Models')
  const connect = page.locator('.provider-routes')
  await expect(connect.getByRole('button', { name: 'Check again' }).first(), 'Claude plan Check again').toBeVisible()
  await expect(connect.getByRole('button', { name: /Sign in with ChatGPT/ }), 'ChatGPT Connect').toBeVisible()
  await expect(connect.getByRole('button', { name: 'Add another provider' }), 'API keys action').toBeVisible()
  await expect(connect.locator('.key-row').first(), 'API key rows load').toBeVisible()
  await expect(connect.getByRole('button', { name: 'Replace' }).first(), 'API key row action').toBeVisible()
})

test('every page: each select, input and switch in a row is displayed and has size', async ({ page }) => {
  test.setTimeout(150_000)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  for (const id of PAGES) {
    await openSettingsPage(page, id)
    await page.locator('.settings-page').first().waitFor()
    await page.waitForTimeout(1500) // providers, models and plugin rows load after the page
    const bad = await page.evaluate(() => [...document.querySelectorAll('.settings-page .set-row :is(select, input:not([type="hidden"]), textarea, [role="switch"], [role="combobox"]), .settings-page .field :is(select, input:not([type="hidden"]), textarea)')]
      .filter((e) => { const s = getComputedStyle(e), b = e.getBoundingClientRect(); const own = e.closest('.sr-only, [hidden], details:not([open])'); return !own && (s.display === 'none' || (b.width === 0 && b.height === 0 && !(e as HTMLInputElement).matches('.ui-hit input, [type="checkbox"], [type="radio"]'))) })
      .map((e) => `${e.tagName}[${e.getAttribute('aria-label') ?? e.id ?? ''}]`))
    expect(bad, `${id}: hidden or zero-size controls`).toEqual([])
    const empty = await page.evaluate(() => [...document.querySelectorAll('.settings-page .set-row-control')].filter((c) => (c as HTMLElement).offsetParent && c.children.length === 0 && !(c.textContent ?? '').trim()).map((c) => (c.closest('.set-row')?.querySelector('.set-row-label')?.textContent ?? '?')))
    expect(empty, `${id}: rows whose control column is empty`).toEqual([])
  }
})
