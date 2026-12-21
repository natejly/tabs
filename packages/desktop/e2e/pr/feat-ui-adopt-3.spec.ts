import { test, expect, shownChat, SHOWN_CHAT } from '../fixtures'

// Step 3: the reaction picker and More menu are Popover and Menu (portaled, flipped inside the window, Escape returns focus to the toolbar button). Screenshots go to qa-shots/ui-adopt-3.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/ui-adopt-3'

test('message toolbar: emoji Popover and More Menu', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const box = shownChat(page).box
  await box.fill('hello there')
  await box.press('Enter')
  const reply = page.locator(`${SHOWN_CHAT} .assistant.msg`).filter({ hasText: 'Mock reply:' }).first()
  await expect(reply).toBeVisible()
  await reply.hover()
  const bar = reply.locator('.reaction-bar')
  const add = bar.getByRole('button', { name: 'Add reaction' })
  await add.click()
  const group = page.getByRole('group', { name: 'Reactions' })
  await expect(group).toBeVisible()
  expect(await group.evaluate((e) => ({ r: getComputedStyle(e).borderTopLeftRadius, portal: e.parentElement === document.body }))).toEqual({ r: '16px', portal: true })
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-reactions.png` })
  await page.keyboard.press('Escape')
  await expect(group).toHaveCount(0)
  await expect(add).toBeFocused()
  await reply.hover()
  await bar.getByRole('button', { name: 'More actions' }).click()
  const menu = page.getByRole('menu', { name: 'More actions' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-more-menu.png` })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})
