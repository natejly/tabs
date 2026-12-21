import { test, expect, shownChat, SHOWN_CHAT } from '../fixtures'
import { mkdirSync } from 'node:fs'

// Visual capture of the controls BG-DD moved onto <Button>: composer "+", top bar, and the app under Increase Contrast and Reduce Transparency. Writes only when BGDD_SHOTS is set.
const dir = process.env.BGDD_SHOTS

test('bg-dd: composer, window, contrast and transparency shots', async ({ page }, testInfo) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const composer = shownChat(page).composer
  await expect(composer).toBeVisible()
  await expect(composer.getByRole('button', { name: 'Attach files' })).toHaveCount(1)
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const name = testInfo.project.name
  await page.locator(`${SHOWN_CHAT} .composer-wrap`).screenshot({ path: `${dir}/composer-${name}.png` })
  await page.screenshot({ path: `${dir}/window-${name}.png` })
  await page.emulateMedia({ contrast: 'more' })
  await page.screenshot({ path: `${dir}/window-${name}-contrast.png` })
  await page.emulateMedia({ contrast: 'no-preference', reducedMotion: 'reduce' })
  await page.screenshot({ path: `${dir}/window-${name}-reduced-motion.png` })
})
