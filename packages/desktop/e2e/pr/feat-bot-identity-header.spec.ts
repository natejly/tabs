import { expect, test } from '../fixtures'

test('chat identity shows the active Bot and follows a switch', async ({ page }) => {
  const open = async (name: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(name)
    await page.keyboard.press('Enter')
  }
  await open('Bot 01')
  const id = page.getByTestId('chat-identity')
  await expect(id).toContainText('Bot 01')
  await open('Bot 02')
  await expect(id).toContainText('Bot 02')
})
