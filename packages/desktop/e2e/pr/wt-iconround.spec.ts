import { expect, test } from '../fixtures'

const chrome = (page: import('@playwright/test').Page, sel: string) =>
  page.locator(sel).first().evaluate((el) => {
    const s = getComputedStyle(el)
    return { radius: s.borderTopLeftRadius, shadow: s.boxShadow, border: s.borderTopWidth }
  })

test('sidebar agent icons and link favicons use the icon radius', async ({ page }) => {
  test.setTimeout(60_000)
  await page.evaluate(() => localStorage.setItem('boathouse.avatarPresence', '0')) // the flat avatars; the 3D rail avatars have their own spec
  await page.reload()
  await expect(page.locator('.rail .pb > svg').first()).toBeVisible()
  expect(await chrome(page, '.rail .pb > svg')).toEqual({ radius: '4px', shadow: 'none', border: '0px' })
  expect(await chrome(page, '.rail .bhm > svg')).toEqual({ radius: '4px', shadow: 'none', border: '0px' })
  const shape = await page.locator('.rail .pb > svg path').first().getAttribute('d')
  expect(shape).toContain('C80,6 94,18 94,50')

  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const box = page.locator('.composer textarea')
  await box.fill('https://github.com')
  await box.press('Enter')
  const icon = page.locator('.assistant', { hasText: 'https://github.com' }).last().locator('img.link-icon')
  await expect(icon).toBeVisible({ timeout: 20_000 })
  expect(await chrome(page, '.assistant img.link-icon')).toEqual({ radius: '4px', shadow: 'none', border: '0px' })
})
