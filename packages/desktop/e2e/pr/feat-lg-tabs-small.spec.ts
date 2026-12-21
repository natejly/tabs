import { expect, test } from '../fixtures'
import { dismissAddress } from '../stage'
import { shotsDir } from '../shots'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'

// LG-TABS round 3: the smallest allowed window (760x480) with a pinned tab and overflow, in glass, Reduce Transparency and Increase Contrast.
// The selected tab must stay distinguishable from the strip in every mode (computed outline or fill differs from an idle tab).
const SHOTS = shotsDir('lg-tabs-small')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.use({ size: { width: 760, height: 480 } })
const tabs = (page: Page) => page.locator('.top-rail .bs-tab')
async function newPage(page: Page): Promise<void> {
  const box = page.getByTestId('newtab').getByRole('combobox')
  for (let attempt = 0; attempt < 5 && !(await box.isVisible().catch(() => false)); attempt++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`)
    await box.waitFor({ state: 'visible', timeout: 4000 }).catch(() => undefined)
  }
  await box.fill('about:blank'); await box.press('Enter')
  await dismissAddress(page)
  await expect(box).toBeHidden({ timeout: 10_000 })
}
const setClass = (page: Page, cls: string, on: boolean) => page.evaluate(([c, o]) => { document.documentElement.classList.toggle(c as string, !!o) }, [cls, on])
const outline = (page: Page) => page.locator('.top-rail .bs-tab.on').first().evaluate((e) => { const s = getComputedStyle(e); return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor } })

test('glass tabs at 760x480: selected tab stays visible under Reduce Transparency and Increase Contrast', async ({ page, theme }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeVisible({ timeout: 20_000 })
  for (let i = 0; i < 8; i++) await newPage(page)
  await tabs(page).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Pin tab/ }).click().catch(async () => { await page.getByText(/^Pin tab$/).click() })
  await expect(page.locator('.top-rail .bs-tab[data-pinned]')).toHaveCount(1)
  await tabs(page).nth(2).click() // the last (active) tab is clipped by the overflow at 760px: select one that is in view
  await expect(tabs(page).nth(2)).toHaveClass(/\bon\b/)
  const clip ={ x: 0, y: 0, width: 760, height: 90 }
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/small-${theme}-${name}.png`, clip }) }

  await setClass(page, 'glass', true)
  await shot('glass')
  expect((await outline(page)).style).toBe('solid')

  // Reduce Transparency: a 1px strong-border keyline marks the selected tab
  await setClass(page, 'glass-solid', true)
  await expect.poll(async () => (await outline(page)).width).toBe('1px')
  expect((await outline(page)).style).toBe('solid')
  await shot('reduce-transparency')
  await setClass(page, 'glass-solid', false)

  await setClass(page, 'hi-contrast', true)
  expect((await outline(page)).width).toBe('3px')
  await shot('increase-contrast')
  await setClass(page, 'hi-contrast', false)
})
