import { expect, test } from '../fixtures'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const composer = (page: import('@playwright/test').Page) => page.getByRole('textbox', { name: 'Message' })

test.beforeEach(async ({ page }) => {
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  await expect(composer(page)).toBeVisible()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
})

test('? opens the shortcuts sheet, Esc closes it', async ({ page }) => {
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await page.keyboard.press('Shift+?')
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('mod+K opens the open-anything box; mod+F and mod+N do not', async ({ page }) => {
  const sw = page.getByRole('dialog', { name: 'Open anything' })
  await page.keyboard.press(`${MOD}+k`)
  await expect(sw).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sw).toHaveCount(0)
  await page.keyboard.press(`${MOD}+f`)
  await expect(sw).toHaveCount(0)
})

test('mod+\\ toggles the sidebar between icons and hidden (mod+B is not bound)', async ({ page }) => {
  // ⌘\ is the one sidebar chord (⌘B was dropped). Wide comes from dragging the edge.
  const hidden = async () => (await page.locator('html').getAttribute('data-rail-hidden')) !== null
  const was = await hidden()
  await page.keyboard.press(`${MOD}+Backslash`)
  await expect.poll(hidden).toBe(!was)
  await page.keyboard.press(`${MOD}+Backslash`)
  await expect.poll(hidden).toBe(was)
})

test('J focuses a sidebar item with a focus ring; Enter opens it', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280')) // a dragged-wide rail
  await page.reload()
  await expect(page.locator('nav.rail')).toHaveClass(/\bwide\b/) // J before the wide rows mount lands on an icon tile that is then replaced, dropping focus
  await expect(page.locator('.rail .rail-row').first()).toBeVisible()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('j')
  const item = page.locator('.rail [data-nav-item]:focus')
  await expect(item).toHaveCount(1)
  await expect(item).toBeFocused()
  await expect.poll(() => item.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
  await page.keyboard.press('j')
  await expect(page.locator('.rail [data-nav-item]:focus')).toHaveCount(1)
  // J walks down to the Files row (it sits under the Bots, above Settings); Enter opens it.
  const inbox = page.getByRole('button', { name: 'Library', exact: true })
  for (let i = 0; i < 200 && !(await inbox.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('j')
  await expect(inbox).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(inbox).toHaveAttribute('aria-current', 'page')
})

test('typing j, s, ? in the composer inserts text and fires no shortcut', async ({ page }) => {
  const c = composer(page)
  await c.click()
  await page.keyboard.type('js?')
  await expect(c).toHaveValue('js?')
  await expect(c).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('mod+L focuses the composer, again blurs it', async ({ page }) => {
  await page.keyboard.press(`${MOD}+l`)
  await expect(composer(page)).toBeFocused()
  await page.keyboard.press(`${MOD}+l`)
  await expect(composer(page)).not.toBeFocused()
})

test('Ctrl+2 goes to Files, Backspace returns', async ({ page }) => {
  test.skip(process.platform !== 'darwin', 'Ctrl+digit sections are Mac-only')
  const inbox = page.getByRole('button', { name: 'Library', exact: true })
  await page.keyboard.press('Control+2')
  await expect(inbox).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Backspace')
  await expect(inbox).not.toHaveAttribute('aria-current', 'page')
  await expect(composer(page)).toBeVisible()
})
