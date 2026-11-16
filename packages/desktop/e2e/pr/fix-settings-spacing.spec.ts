import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { devOn } from '../devMode'
import { openSettingsPage, PAGE_LABELS } from '../settingsNav'

// SETTINGS_SHOTS=<dir> SETTINGS_SIZE=1440x900 writes one screenshot per Settings page (QA, not part of the normal run).
const shots = process.env.SETTINGS_SHOTS
const [sw, sh] = (process.env.SETTINGS_SIZE ?? '').split('x').map(Number)
if (shots && sw && sh) test.use({ size: { width: sw, height: sh } })

const PAGES = Object.keys(PAGE_LABELS)

test.describe('settings screenshots', () => {
  test.skip(!shots, 'set SETTINGS_SHOTS to capture')
  test('every page', async ({ page, theme }) => {
    test.setTimeout(240_000)
    mkdirSync(shots!, { recursive: true })
    await devOn(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    for (const id of PAGES) {
      await openSettingsPage(page, id)
      await page.waitForTimeout(600)
      await page.screenshot({ path: join(shots!, `${id.replace('/', '-')}-${theme}-${sw}.png`) })
    }
  })
})

test('every page: one column, 17/24 section titles, 32px controls, no fractional type', async ({ page, theme }) => {
  test.setTimeout(120_000)
  await devOn(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const lefts = new Set<number>()
  for (const id of PAGES) {
    await openSettingsPage(page, id)
    await page.locator('.settings-page > .sec').first().waitFor()
    const m = await page.evaluate(() => {
      const px = (e: Element, p: string) => parseFloat(getComputedStyle(e).getPropertyValue(p))
      const pg = document.querySelector('.settings-page')!.getBoundingClientRect()
      const titles = [...document.querySelectorAll('.settings-page > .sec > .sec-title')]
      const ctl = [...document.querySelectorAll('.settings-page .set-row-control > select, .settings-page .set-row-control > .btn:not(.icon)')].filter((e) => (e as HTMLElement).offsetParent)
      return {
        left: Math.round(pg.left), wide: pg.width <= 720,
        titles: titles.map((t) => [px(t, 'font-size'), px(t, 'line-height')]),
        ctl: ctl.map((c) => [c.getBoundingClientRect().height, px(c, 'border-top-left-radius')]),
        frac: [...document.querySelectorAll('.settings *')].filter((e) => (e as HTMLElement).offsetParent && !Number.isInteger(px(e, 'font-size')) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((e) => `${e.tagName}.${e.className}=${getComputedStyle(e).fontSize}`).slice(0, 5),
      }
    })
    lefts.add(m.left)
    expect(m.wide, id).toBe(true)
    for (const t of m.titles) expect(t, id).toEqual([17, 24])
    for (const c of m.ctl) expect(c, id).toEqual([32, 8])
    expect(m.frac, `${id} has fractional font sizes`).toEqual([])
  }
  expect([...lefts].length, `page column left edge per page, ${theme}`).toBe(1)
})
