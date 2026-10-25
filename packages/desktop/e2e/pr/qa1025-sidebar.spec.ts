import { expect, test } from '../fixtures'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('bot right-click menu has the full item set with a red two-step Delete', async ({ page }) => {
  await page.locator('.rail-bot[aria-label="Bot 02"]').click({ button: 'right' })
  const menu = page.locator('.ctx-menu')
  for (const n of ['Edit', 'Pin', 'Move to crew', 'New chat', 'Hide from sidebar', 'Archive…', 'Replace…', 'Delete']) {
    await expect(menu.getByRole('menuitem', { name: n })).toBeVisible()
  }
  expect(await menu.getByRole('menuitem', { name: 'Delete' }).evaluate((e) => getComputedStyle(e).color)).not.toBe(await menu.getByRole('menuitem', { name: 'Edit' }).evaluate((e) => getComputedStyle(e).color))
  await menu.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(menu.getByRole('menuitem', { name: /Click to confirm/ })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('hidden bots: hide from menu, restore from the Hidden section, and from ⌘K', async ({ page }) => {
  const bot = (n: string) => page.locator(`.rail-bot[aria-label="${n}"]`)
  // 1. hide via the menu, then restore by clicking it in the Hidden section
  await bot('Bot 02').click({ button: 'right' })
  await page.locator('.ctx-menu').getByRole('menuitem', { name: 'Hide from sidebar' }).click()
  await expect(bot('Bot 02')).toHaveCount(0)
  const hidden = page.locator('.rail-bench')
  await expect(hidden).toBeVisible()
  await hidden.click()
  await expect(bot('Bot 02')).toBeVisible()
  await bot('Bot 02').click() // clicking a hidden bot unhides + opens it
  await expect(page.getByRole('region', { name: /Bot 02/ }).first()).toBeVisible()

  // 2. hide another, switch away, restore through ⌘K
  await bot('Bot 01').click()
  await bot('Bot 02').click({ button: 'right' })
  await page.locator('.ctx-menu').getByRole('menuitem', { name: 'Hide from sidebar' }).click()
  await expect(page.locator('.rail-bot.hidden-bot[aria-label="Bot 02"]')).toBeVisible() // Hidden section is still open
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette input').fill('Bot 02')
  await expect(page.locator('.palette').getByText('Hidden', { exact: true })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.palette')).toHaveCount(0)
  await expect(page.locator('.rail-bot.hidden-bot[aria-label="Bot 02"]')).toHaveCount(0)
  await expect(bot('Bot 02')).toBeVisible()
})

test('crews reply to an owner message (fake provider) and ⌘I toggles bot + crew panes', async ({ page }) => {
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('hello crew')
  await box.press('Enter')
  await expect(page.locator('.sender-run .sender-name').first()).toBeVisible({ timeout: 30_000 })
  expect(await page.locator('.sender-run').count()).toBeGreaterThan(0)

  const pane = page.locator('.right-pane')
  await page.keyboard.press(`${mod}+i`)
  await expect(pane.getByRole('heading', { name: 'Members' })).toBeVisible()
  await page.keyboard.press(`${mod}+i`)
  await expect(pane).toHaveCount(0)

  await page.locator('.rail-bot[aria-label="Bot 01"]').click()
  await page.keyboard.press(`${mod}+i`)
  await expect(pane).toBeVisible()
  expect(await pane.getByRole('tab').count()).toBeGreaterThan(1)
  await page.keyboard.press(`${mod}+i`)
  await expect(pane).toHaveCount(0)
})

test('⌘1 opens the first Bot in the rail order', async ({ page }) => {
  const first = page.locator('[data-shortcut="agent:1"]').first()
  await expect(first).toBeAttached()
  const id = await first.getAttribute('data-id')
  await page.locator('.rail-bot[aria-label="Bot 24"]').click().catch(() => {})
  await page.keyboard.press(`${mod}+1`)
  await expect(page.locator(`[data-id="${id}"][aria-current], [data-id="${id}"].active`).first()).toBeVisible()
})
