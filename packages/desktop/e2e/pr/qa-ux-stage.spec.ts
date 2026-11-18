import { expect, test, openBotChat } from '../fixtures'

// A page that cannot load said only "ERR_UNSAFE_PORT" and offered nothing to do.
test('a page that fails to load says why in plain words and offers Try again', async ({ page }) => {
  await openBotChat(page, 'Bot 01')
  await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.press('ControlOrMeta+t')
  await page.keyboard.type('localhost:1/x')
  await page.keyboard.press('Enter')
  const fail = page.locator('.web-fail')
  await expect(fail).toContainText('This page did not load')
  await expect(fail).not.toContainText('ERR_')
  await expect(fail).toContainText('blocks this address')
  await expect(fail.getByRole('button', { name: 'Try again' })).toBeVisible()
})
