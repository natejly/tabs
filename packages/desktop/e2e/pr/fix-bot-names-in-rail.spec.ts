import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings > Look and feel > "Show Bot names": a small name under each Bot icon in the left rail (the sidebar Cmd+B shows). Never in the chat.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const SWITCH = 'Show Bot names'
const setViaApi = (env: { url: string; token: string }, on: boolean) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ showBotNames: on }) })
const toggle = async (page: Page, on: boolean) => {
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: SWITCH })
  await expect(sw).toBeVisible()
  if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', String(on))
}
test.afterEach(async ({ env }) => { await setViaApi(env, false) })

test('rail: names show under Bot icons when on, never in the chat, and not when off', async ({ page, env, theme }) => {
  const labels = page.locator('.rail .rail-tile.rail-bot .rail-label')
  const tiles = page.locator('.rail .rail-tile.rail-bot')

  await test.step('off by default: no names in the rail', async () => {
    await openSettingsPage(page, 'General')
    await expect(page.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'false')
    await expect(tiles.first()).toBeVisible()
    await expect(labels).toHaveCount(0)
  })

  await test.step('on: every Bot tile carries its name, one line, inside the tile', async () => {
    await toggle(page, true)
    const n = await tiles.count()
    expect(n).toBeGreaterThan(0)
    await expect(labels).toHaveCount(n)
    for (let i = 0; i < n; i++) {
      const tile = tiles.nth(i), label = labels.nth(i)
      await expect(label).toHaveText((await tile.getAttribute('aria-label'))!)
      const [t, l] = [await tile.boundingBox(), await label.boundingBox()]
      expect(l!.height, 'one line').toBeLessThanOrEqual(16)
      expect(l!.x >= t!.x - 0.5 && l!.x + l!.width <= t!.x + t!.width + 0.5 && l!.y + l!.height <= t!.y + t!.height + 0.5, 'label inside the tile').toBe(true)
    }
    const rail = await page.locator('nav.rail').boundingBox()
    for (let i = 0; i < n; i++) { const t = (await tiles.nth(i).boundingBox())!; expect(t.x + t.width).toBeLessThanOrEqual(rail!.x + rail!.width) }
  })

  await test.step('the chat has no Bot name label', async () => {
    const name = (await tiles.first().getAttribute('aria-label'))!
    await openBotChat(page, name)
    await expect(page.locator(`${SHOWN_CHAT} .transcript:visible .sender-name`)).toHaveCount(0)
    await expect(page.locator('[data-bot-name]')).toHaveCount(0)
  })

  await test.step('screenshots', async () => {
    await page.locator('nav.rail').screenshot({ path: shotPath('bot-names-in-rail', `rail-names-${theme}.png`) })
    await page.locator('nav.rail').evaluate((el) => { el.classList.add('x-above') })
    await page.addStyleTag({ content: '.x-above .rail-tile.captioned { flex-direction: column-reverse }' })
    await page.locator('nav.rail').screenshot({ path: shotPath('bot-names-in-rail', `rail-names-above-${theme}.png`) })
  })

  await test.step('off again: names go', async () => {
    await toggle(page, false)
    await expect(labels).toHaveCount(0)
  })
})
