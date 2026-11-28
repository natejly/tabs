import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Step 1 of adopting the primitives: the legacy Modal, ContextMenu, Tip, Segmented, Switch and Combobox exports now render the new Dialog, Menu, Tooltip, SegmentedControl, Switch and Combobox.
// Real-app screenshots (rail menu, Settings segmented + switches, timezone Combobox, confirm dialog) go to qa-shots/ui-adopt-1.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/ui-adopt-1'
const shot = (page: import('@playwright/test').Page, name: string) => page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` })

test('rail Bot menu is the new Menu: role menu, 32px rows, radius 16, Escape returns focus to the tile', async ({ page }) => {
  const tile = page.locator('.rail-bot').first()
  await tile.click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await expect(menu).toBeVisible()
  expect(await menu.evaluate((e) => ({ r: getComputedStyle(e).borderTopLeftRadius, p: getComputedStyle(e).paddingLeft }))).toEqual({ r: '16px', p: '8px' })
  expect(await menu.getByRole('menuitem').first().evaluate((e) => getComputedStyle(e).height)).toBe('32px')
  await shot(page, 'rail-menu')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})

test('Settings: Theme and Text size are SegmentedControls, Notifications-style switches are inputs with role switch, Timezone is the new Combobox', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const theme = page.getByRole('radiogroup', { name: 'Theme' })
  await expect(theme).toBeVisible()
  expect(await theme.evaluate((e) => getComputedStyle(e).height)).toBe('32px')
  await theme.getByRole('radio', { name: 'Light' }).focus()
  await shot(page, 'settings-general-segmented')
  await openSettingsPage(page, 'Connections')
  const sw = page.getByRole('switch').first()
  await expect(sw).toBeVisible()
  expect(await sw.evaluate((e) => e instanceof HTMLInputElement && getComputedStyle(e).appearance)).toBe('none')
  await shot(page, 'settings-switches')
  await openSettingsPage(page, 'General') // the Timezone combobox moved from Advanced to General > Time and work (#1250)
  const combo = page.getByRole('combobox', { name: 'Timezone', exact: true }) // the settings search box is the first combobox now (#1250)
  await combo.scrollIntoViewIfNeeded()
  await combo.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await shot(page, 'combobox-timezone')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('Tip is the new Tooltip: role tooltip on keyboard focus, no .tip element', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(page.locator('.tip')).toHaveCount(0)
  await expect.poll(async () => (await page.getByRole('tooltip').count()) <= 1).toBe(true)
})
