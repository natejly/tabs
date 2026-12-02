import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { dismissAddress } from '../stage'

// The `newtab` kind: ⌘T, the Open button and the strip's + open or focus one New tab; picking turns it into the pick; Esc clears then closes; ⌘L on a panel acts like ⌘T; it is never restored.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/newtab-wiring'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab: one per scope from ⌘T, Open and +; a pick replaces it in place; Esc clears then closes; ⌘L on a panel focuses the composer; not restored', async ({ page, theme, size: vp }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  const tabs = page.locator('.stage-item[data-kind="newtab"]')
  const field = page.getByTestId('newtab').getByRole('combobox')
  const strip = page.locator('.top-rail .bs-tab[data-kind="newtab"]')

  await page.keyboard.press(`${MOD}+t`)
  await expect(tabs).toHaveCount(1)
  await expect(field).toBeFocused()
  await expect(strip).toHaveCount(1)
  await expect(strip.locator('.bs-ico svg')).toBeVisible() // a plus, no Bot face
  await expect(strip.locator('.bs-ico img, .bs-ico .avatar')).toHaveCount(0)
  await shot('empty')
  // ⌘T, Open and + all front it again: never a second one
  await page.mouse.click(10, 500) // focus off the field
  await page.keyboard.press(`${MOD}+t`)
  await expect(field).toBeFocused()
  await page.keyboard.press(`${MOD}+t`) // again: the New tab is fronted, never a second one
  await expect(tabs).toHaveCount(1)
  await expect(field).toBeFocused()

  // ↵ on a typed address: a blank page replaces the New tab in the same place
  await field.fill('about:blank'); await field.press('Enter')
  await expect(tabs).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible()
  await dismissAddress(page) // a blank page asks where to go
  // ⇧↵ opens beside: the New tab stays with its text
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // the new page may have taken focus into its guest, where ⌘T never reaches the app
  await page.keyboard.press(`${MOD}+t`)
  await expect(tabs).toHaveCount(1)
  await field.fill('http://127.0.0.1:9/'); await field.press('Shift+Enter') // a local address nothing listens on: a page that starts on it, so no address overlay
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await expect(tabs).toHaveCount(1)
  await expect(field).toHaveValue('http://127.0.0.1:9/') // it keeps its text

  // Esc: clear first, then close
  await field.focus()
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(tabs).toHaveCount(0)

  // ⌘L on a panel focuses the composer; it no longer opens a New tab (#1193)
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // focus off any page guest: its keys never reach the app
  await page.keyboard.press(`${MOD}+Shift+i`) // Details (in a narrow window the Bot name opens the chat instead)
  await page.locator('.stage-item[data-kind="pane"]:not(.kept)').click({ position: { x: 60, y: 120 } })
  await page.keyboard.press(`${MOD}+l`)
  await expect(tabs).toHaveCount(0)
  await expect(page.locator('.composer textarea').first()).toBeFocused()
  await page.keyboard.press(`${MOD}+t`)
  await expect(tabs).toHaveCount(1)
  await expect(field).toBeFocused() // ⌘L goes to the composer everywhere now; the New tab's own field takes focus when it opens

  // not restored after a reload
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.stage-item[data-kind="newtab"]')).toHaveCount(0)
})
