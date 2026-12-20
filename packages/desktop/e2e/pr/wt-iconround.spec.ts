import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

const chrome = (page: import('@playwright/test').Page, sel: string) =>
  page.locator(sel).first().evaluate((el) => {
    const s = getComputedStyle(el)
    return { radius: s.borderTopLeftRadius, shadow: s.boxShadow, border: s.borderTopWidth }
  })

// The rail wears Crewmate characters now, so only the link favicons keep the icon radius.
test('link favicons use the icon radius', async ({ page }) => {
  test.setTimeout(60_000)
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = shownChat(page).box
  await box.fill('https://github.com')
  await box.press('Enter')
  const icon = page.locator(`${SHOWN_CHAT} .assistant`, { hasText: 'https://github.com' }).last().locator('img.link-icon')
  await expect(icon).toBeVisible({ timeout: 20_000 })
  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius-icon').trim()) // the icon radius token, 6px today
  expect(token).toMatch(/^\d+px$/)
  expect(await chrome(page, '.assistant img.link-icon')).toEqual({ radius: token, shadow: 'none', border: '0px' })
})
