import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

// MODE_SHOTS=<dir> saves screenshots (menu open, Auto · Plan, Skip on).
const SHOTS = process.env.MODE_SHOTS
const bar = (page: Page) => page.locator(`${SHOWN_CHAT} .composer-meta`)
const chip = (page: Page) => bar(page).getByRole('button', { name: /^Mode:/ })
const shot = async (page: Page, name: string, theme: string) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const b = (await page.locator(`${SHOWN_CHAT} .composer-meta`).boundingBox())!
  const [W, H] = await page.evaluate(() => [innerWidth, innerHeight])
  const x = Math.max(0, W - 1000), y = Math.max(0, b.y - 420)
  await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, clip: { x, y, width: W - x, height: Math.min(520, H - y) } })
}

test.beforeEach(async ({ page, env }) => {
  await fetch(`${env.url}/api/agents/${env.throwaway}`, { method: 'PATCH', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ autonomy: 'careful', skipPermissions: false, autoMode: false, planMode: false }) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Throwaway', exact: true }).click()
  await expect(chip(page)).toBeVisible()
})

test('the chip shows the Bot\'s level and the menu lists the levels, Plan first and Skip', async ({ page, theme }) => {
  await expect(chip(page)).toHaveAccessibleName('Mode: Ask first')
  await chip(page).click()
  const menu = page.getByRole('menu', { name: 'Permission mode' })
  await expect(menu.getByRole('menuitemcheckbox')).toHaveText([/^Ask first/, /^Auto \(review, then act\)/, /^Act on its own/, /^Plan first/, /^Skip permissions/])
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Ask first/ })).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByRole('menuitem', { name: /Default for all Bots/ })).toBeVisible()
  await shot(page, 'menu-open', theme)
})

test('picking Auto persists after reload and is stored on the Bot and Settings opens from the footer; Plan first combines', async ({ page, env, theme }) => {
  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Auto/ }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Plan first/ }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto · Plan')
  await shot(page, 'auto-plan', theme)

  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Throwaway', exact: true }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto · Plan')

  // The same fields the Bot editor and Settings read: the Bot's level override, Skip off, Plan on.
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; autonomy?: string; skipPermissions?: boolean; planMode?: boolean }[]
  const me = bots.find((b) => b.id === env.throwaway)!
  expect([me.autonomy, !!me.skipPermissions, !!me.planMode]).toEqual(['balanced', false, true])

  await chip(page).click()
  await page.getByRole('menuitem', { name: /Default for all Bots/ }).click()
  await expect(page.locator('.settings-page').first()).toBeVisible()
})

test('Skip permissions needs the confirm (focus on Cancel) and turns the chip orange (warning)', async ({ page, theme }) => {
  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Skip permissions/ }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Skip permissions?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Ask first')

  await chip(page).click()
  await page.getByRole('menuitemcheckbox', { name: /^Skip permissions/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Skip permissions' }).click()
  await expect(chip(page)).toHaveAccessibleName('Mode: Skip permissions')
  const bad = await page.evaluate(() => { const s = document.createElement('i'); s.style.color = 'var(--warn)'; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c })
  await expect.poll(() => chip(page).evaluate((el) => getComputedStyle(el).color)).toBe(bad) // the colour transitions in
  await shot(page, 'skip-on', theme)
})

test('the cycle shortcut goes Ask, Auto, Act, Ask and never enters Skip', async ({ page }) => {
  const box = shownChat(page).box
  await box.click()
  await box.press('ControlOrMeta+Shift+M')
  await expect(chip(page)).toHaveAccessibleName('Mode: Auto')
  await box.press('ControlOrMeta+Shift+M')
  await page.getByRole('dialog', { name: 'Act on its own?' }).getByRole('button', { name: 'Turn on', exact: true }).click() // reaching Act asks first, as in Settings
  await expect(chip(page)).toHaveAccessibleName('Mode: Act on its own')
  await box.press('ControlOrMeta+Shift+M')
  await expect(chip(page)).toHaveAccessibleName('Mode: Ask first')
})
