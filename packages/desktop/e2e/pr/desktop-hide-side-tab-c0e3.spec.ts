import { expect, test } from '../fixtures'

const bot = (id: string) => `.rail-bot[data-id="${id}"]`

test('native full screen: picking a Bot hides the rail; outside full screen it stays', async ({ page, env }) => {
  const html = page.locator('html')
  await page.locator('.rail').waitFor()
  await page.locator(bot(env.throwaway)).click()
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)

  await page.evaluate(() => document.documentElement.classList.add('native-fs'))
  await page.locator(bot(env.throwaway)).click()
  await expect(html).toHaveAttribute('data-rail-hidden', /.*/)

  await page.keyboard.press('ControlOrMeta+\\')
  await expect(html).not.toHaveAttribute('data-rail-hidden', /.*/)
  await page.evaluate(() => document.documentElement.classList.remove('native-fs'))
})
