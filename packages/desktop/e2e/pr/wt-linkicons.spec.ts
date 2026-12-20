import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

test('chat shows a brand icon on a known link and no icon when there is none', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = shownChat(page).box
  // The fake model keeps only the last 200 characters of the wrapped user message, so each check is one short send.
  const send = async (text: string, needle: string) => {
    await box.fill(text)
    await box.press('Enter')
    const reply = page.locator(`${SHOWN_CHAT} .assistant`, { hasText: needle }).last()
    await expect(reply).toBeVisible({ timeout: 20_000 })
    return reply
  }

  const gh = (await send('https://github.com', 'https://github.com')).locator('a[href="https://github.com"]')
  const icon = gh.locator('img.link-icon')
  await expect(icon).toBeVisible()
  const size = await icon.evaluate((el) => ({ w: (el as HTMLImageElement).clientWidth, h: (el as HTMLImageElement).clientHeight }))
  expect(size).toEqual({ w: 14, h: 14 })
  await expect(page.locator('img[src*="/api/favicon"]')).toHaveCount(0)

  const meet = await send('[zzmeet](meeting:a)', 'zzmeet')
  await expect(meet.locator('a[href="meeting:a"]')).toBeVisible()
  await expect(meet.locator('a[href="meeting:a"] img')).toHaveCount(0)

  const code = await send('`https://github.com/x`', 'github.com/x')
  await expect(code.locator('code')).toContainText('https://github.com/x')
  await expect(code.locator('code img')).toHaveCount(0)
  await expect(page.locator('img[src*="duckduckgo"]')).toHaveCount(0)
})
