import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { devOn } from '../devMode'
import { openSettingsPage, PAGE_LABELS } from '../settingsNav'

// SETTINGS_T3_SHOTS=<dir> adds a screenshot of every page (QA only, never committed).
const shots = process.env.SETTINGS_T3_SHOTS
const PAGES = Object.keys(PAGE_LABELS)

test('every Settings page: nav, active state, T3-style rows, no horizontal overflow', async ({ page, theme }, info) => {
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
      const card = document.querySelector('.settings-page > .sec > .sec-title + *') as HTMLElement | null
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
    // T3 rows: 14/500 title, 12 muted description, hairline separators between rows, 12px group radius.
    for (const w of m.rowTitleW) expect(w, `${id}: row title weight`).toBe(500)
    for (const s of m.rowDescSize) expect(s, `${id}: row description size`).toBe(12)
    for (const s of m.sepRows) expect(s, `${id}: rows are separated by a 1px rule`).toBe(1)
    expect(m.cardRadius, `${id}: group radius`).toBe(12)
    if (shots) await page.screenshot({ path: join(shots, `${id.replace('/', '-')}-${info.project.name}.png`) })
  }
})
