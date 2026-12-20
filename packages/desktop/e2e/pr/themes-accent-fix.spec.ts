import { mkdirSync } from 'node:fs'
import { ACCENTS, THEMES } from '@boathouse/protocol'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { call } from '../chatfix'
import { openSettingsPage } from '../settingsNav'

const SHOTS = process.env.SHOTS
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
const accentVar = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent').trim().toLowerCase())

const settingsAppearance = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
}
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
}

test('accent picker applies, persists across reload, and the swatches tell the truth', async ({ page, boot, theme, env }) => {
  test.setTimeout(120_000)
  await settingsAppearance(page)
  const accents = page.getByRole('radiogroup', { name: 'Accent' })
  const base = theme === 'dark' ? 'd' : 'l'
  const want = ACCENTS.pink[base][0]
  const defaultBg = await accents.getByRole('radio', { name: 'default' }).evaluate((e) => getComputedStyle(e).backgroundColor)
  try {
    await accents.getByRole('radio', { name: 'pink' }).click()
    await expect.poll(() => accentVar(page)).toBe(want)
    const pink = accents.getByRole('radio', { name: 'pink' })
    await expect(pink).toHaveAttribute('aria-checked', 'true')
    expect(await pink.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(rgb(want))
    const dflt = await accents.getByRole('radio', { name: 'default' }).evaluate((e) => getComputedStyle(e).backgroundColor)
    expect(dflt).toBe(defaultBg) // does not mirror the picked accent
    expect(dflt).not.toBe(rgb(want))
    await expect.poll(async () => (await call(env, 'GET', '/api/settings')).accent).toBe('pink') // the swatch applies at once, the save lands a beat later: reload only once it has
    await boot()
    await expect.poll(() => accentVar(page)).toBe(want)
    await settingsAppearance(page)
    await expect(page.getByRole('radiogroup', { name: 'Accent' }).getByRole('radio', { name: 'pink' })).toHaveAttribute('aria-checked', 'true')
  } finally {
    await page.getByRole('radiogroup', { name: 'Accent' }).getByRole('radio', { name: 'default' }).click()
  }
})

test('every theme applies its background; screenshots with SHOTS', async ({ page, theme }) => {
  test.setTimeout(240_000)
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  await settingsAppearance(page)
  let replied = false
  try {
    for (const t of THEMES) {
      await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: t.label, exact: true }).click()
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.main')!).backgroundColor)).toBe(rgb(t.t.bg)) // .main is the panel on the page background; body is transparent under vibrancy and .app is the darker frame
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(t.base)
      if (!SHOTS) continue
      await page.screenshot({ path: `${SHOTS}/${t.id}-settings.png` })
      await openBot(page, 'Bot 02')
      if (!replied) {
        const box = shownChat(page).box
        await box.fill('Hello! Show me a list and a code sample.')
        await box.press('Enter')
        await expect(page.locator(`${SHOWN_CHAT} .assistant .md`).first()).toBeVisible({ timeout: 30_000 })
        await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0, { timeout: 30_000 })
        replied = true
      }
      await page.screenshot({ path: `${SHOTS}/${t.id}-chat.png` })
      await settingsAppearance(page)
    }
  } finally {
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: theme === 'dark' ? 'Dark' : 'Light', exact: true }).click() // the worker is shared with other specs
  }
})
