import type { ElectronApplication } from '@playwright/test'
import { expect, test } from '../fixtures'

const bot = (id: string) => `.rail-bot[data-id="${id}"]`
// Not a real macOS Space (it would take over the screen the suite runs on): main's own 'desktop:fullscreen' message, the one enter/leave-full-screen send, so the renderer sets html.native-fs itself.
const fullscreen = (app: ElectronApplication, on: boolean) => app.evaluate(({ BrowserWindow }, v) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:fullscreen', v) }, on)

test('native full screen: picking a Bot keeps the sidebar and opens the Bot', async ({ page, env }) => {
  const html = page.locator('html')
  const rail = page.locator('.rail')
  await rail.waitFor()
  await page.locator(bot(env.throwaway)).click()
  await expect(page.locator(bot(env.throwaway))).toHaveClass(/\bactive\b/)
  const other = await page.locator('.rail-bot:not(.active):not(.hidden-bot)').first().getAttribute('data-id')
  expect(other).toBeTruthy()

  await fullscreen(env.app, true)
  try {
    await expect(page.locator('html.native-fs')).toHaveCount(1)
    for (const id of [other!, env.throwaway]) {
      await page.locator(bot(id)).click()
      await expect(page.locator(bot(id))).toHaveClass(/\bactive\b/)
      await page.waitForTimeout(300) // the old hide ran a 120ms collapse after the pick
      await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
      await expect(rail).toBeVisible()
    }

    // The owner's own hide still holds in full screen and after leaving it.
    await page.keyboard.press('ControlOrMeta+\\')
    await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
    await fullscreen(env.app, false)
    await expect(page.locator('html.native-fs')).toHaveCount(0)
    await expect(html).toHaveAttribute('data-rail-hidden', /.*/)
  } finally {
    await fullscreen(env.app, false)
    if (await html.getAttribute('data-rail-hidden') !== null) await page.keyboard.press('ControlOrMeta+\\')
  }
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await page.locator(bot(other!)).click()
  await expect(page.locator(bot(other!))).toHaveClass(/\bactive\b/)
  await expect(rail).toBeVisible()
})
