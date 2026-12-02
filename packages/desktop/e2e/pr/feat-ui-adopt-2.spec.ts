import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Step 2: every static `<button className="btn ...">` outside the browser/stage/composer files is now `<Button>`. Screenshots of buttons in the real app go to qa-shots/ui-adopt-2.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/ui-adopt-2'
const shot = (page: import('@playwright/test').Page, name: string) => page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` })

test('Settings buttons are Button: 32px, radius 8, one focus outline', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Connections')
  const b = page.getByRole('button', { name: 'App Store' })
  await expect(b).toBeVisible()
  expect(await b.evaluate((e) => ({ cls: e.className.includes('ui-btn'), h: getComputedStyle(e).height, r: getComputedStyle(e).borderTopLeftRadius }))).toEqual({ cls: true, h: '32px', r: '8px' })
  await page.keyboard.press('Shift'); await b.focus()
  expect(await b.evaluate((e) => getComputedStyle(e).outlineWidth)).toBe('2px')
  await shot(page, 'settings-connections')
  await openSettingsPage(page, 'General')
  await shot(page, 'settings-general')
})

test('Bot editor dialog footer buttons', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('New bot')
  await page.getByRole('option', { name: /New bot/i }).first().click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  expect(await dlg.getByRole('button').last().evaluate((e) => e.className.includes('ui-btn'))).toBe(true)
  await shot(page, 'bot-editor')
})
