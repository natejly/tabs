import { readFileSync, writeFileSync } from 'node:fs'
import { themeById } from '@boathouse/protocol'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { call } from '../chatfix'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Theme cards in Settings > Appearance, the Mod+Alt+A picker, the setup "Look" row and a Bot restyling the app on request.
type Env = { url: string; token: string }
const attrs = (page: Page) => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, id: document.documentElement.dataset.themeId }))
const saved = (env: Env) => call(env, 'GET', '/api/settings')
const appearance = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
}
const MINE = { id: 'custom-dusk', label: 'Dusk', base: 'dark', t: { bg: '#201a17', accent: '#faa06e' } }

test('cards pick a light and a dark theme, and the mode switches between them', async ({ page, env }) => {
  await appearance(page)
  const built = page.getByRole('group', { name: 'Built-in themes' })
  await built.getByRole('button', { name: 'Use Ocean Light for light mode' }).click()
  await built.getByRole('button', { name: 'Use Ember Dark for dark mode' }).click()
  await expect.poll(async () => { const s = await saved(env); return [s.themeLight, s.themeDark] }).toEqual(['ocean', 'ember-dark'])
  await expect(page.getByTestId('light-theme-name')).toHaveText('Ocean Light')
  await expect(page.getByTestId('dark-theme-name')).toHaveText('Ember Dark')
  await expect(built.getByRole('button', { name: 'Use Ember Dark for dark mode' })).toHaveAttribute('aria-pressed', 'true')
  const mode = page.getByRole('radiogroup', { name: 'Mode' })
  await mode.getByRole('radio', { name: 'Light' }).click()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'light', id: 'ocean' })
  await mode.getByRole('radio', { name: 'Dark' }).click()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'ember-dark' })
  await mode.getByRole('radio', { name: 'System' }).click()
  await expect.poll(async () => (await saved(env)).theme).toBe('system')
  // the name of a paired card sets both halves
  await built.getByRole('button', { name: 'Use Iris for light and dark' }).click()
  await expect.poll(async () => { const s = await saved(env); return [s.themeLight, s.themeDark] }).toEqual(['iris', 'iris-dark'])
})

test('the cards work from the keyboard: one tab stop, arrows move, Enter picks', async ({ page, env }) => {
  await appearance(page)
  const built = page.getByRole('group', { name: 'Built-in themes' })
  await expect(built.locator('[data-pick][tabindex="0"]')).toHaveCount(1)
  const first = built.getByRole('button', { name: 'Use Light for light mode' })
  await first.focus()
  await page.keyboard.press('ArrowRight')
  await expect(built.getByRole('button', { name: 'Use Dark for dark mode' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(first).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const below = await page.evaluate(() => document.activeElement?.getAttribute('data-pick'))
  expect(below).not.toBe('light')
  await page.keyboard.press('Enter')
  const def = themeById(below!)
  await expect.poll(async () => (await saved(env))[def.base === 'light' ? 'themeLight' : 'themeDark']).toBe(def.id)
})

test('your own theme has Edit, Duplicate, Export and Remove on its card', async ({ page, env }) => {
  await call(env, 'PUT', '/api/settings', { ...(await saved(env)), customThemes: [MINE] })
  await page.reload(); await page.locator('.rail').waitFor()
  await appearance(page)
  const mine = page.getByRole('group', { name: 'Your themes' })
  await page.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Dark' }).click()
  await mine.getByRole('button', { name: 'Use Dusk for dark mode' }).click()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'custom-dusk' })
  const [download] = await Promise.all([page.waitForEvent('download').catch(() => null), mine.getByRole('button', { name: 'Export Dusk' }).click()])
  if (download) await download.cancel()
  await mine.getByRole('button', { name: 'Edit Dusk' }).click()
  await expect(page.getByRole('complementary', { name: 'Edit theme' })).toBeVisible()
  await page.getByRole('complementary', { name: 'Edit theme' }).getByRole('button', { name: 'Cancel' }).click()
  await mine.getByRole('button', { name: 'Duplicate Dusk' }).click()
  await page.getByRole('complementary', { name: 'Edit theme' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(mine.locator('[data-theme-card]')).toHaveCount(2)
  await mine.getByRole('button', { name: 'Remove Dusk', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await expect(mine.locator('[data-theme-card]')).toHaveCount(1)
  await expect.poll(() => attrs(page)).not.toEqual({ theme: 'dark', id: 'custom-dusk' })
})

test('Change theme opens the picker: moving previews, Esc puts the old one back, Enter picks', async ({ page, env }) => {
  const before = await attrs(page)
  await page.keyboard.press('ControlOrMeta+Alt+a')
  const picker = page.getByRole('dialog', { name: 'Change theme' })
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: 'Use Grove Dark for dark mode' }).hover()
  await expect.poll(async () => (await attrs(page)).id).toBe('grove-dark')
  expect((await saved(env)).themeDark).not.toBe('grove-dark') // a preview saves nothing
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect.poll(() => attrs(page)).toEqual(before)
  await page.keyboard.press('ControlOrMeta+Alt+a')
  await expect(picker.locator('[data-pick]:focus')).toHaveCount(1)
  await page.keyboard.press('ArrowRight')
  const next = await page.evaluate(() => document.activeElement!.getAttribute('data-pick'))
  await expect.poll(async () => (await attrs(page)).id).toBe(next)
  await page.keyboard.press('Enter')
  await expect(picker).toBeHidden()
  const def = themeById(next!)
  await expect.poll(async () => (await saved(env))[def.base === 'light' ? 'themeLight' : 'themeDark']).toBe(def.id)
})

test('the command palette has Change appearance', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.locator('.palette input')).toBeFocused() // opening clears the box: typing before that is lost
  await page.locator('.palette input').fill('>Appearance: Light')
  await page.getByRole('option', { name: /Appearance: Light/ }).first().click()
  await expect.poll(async () => themeById((await saved(env)).theme).base).toBe('light') // the light half, whichever theme that is
})

test('the setup row Look applies at once and counts as done', async ({ page, env }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  try {
    await page.reload()
    const setup = page.getByRole('dialog', { name: 'Setup' })
    const row = setup.locator('[data-section="look"]')
    await row.getByRole('button', { name: 'Choose: Look' }).click()
    await row.getByRole('button', { name: 'Use Nord for dark mode' }).click()
    await row.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Dark' }).click()
    await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'nord' })
    await row.getByRole('radiogroup', { name: 'Accent' }).getByRole('radio', { name: 'green' }).click()
    await expect.poll(async () => (await saved(env)).accent).toBe('green')
    await row.getByRole('radiogroup', { name: 'Text size' }).getByRole('radio', { name: 'Large' }).click()
    await expect.poll(async () => (await saved(env)).density).toBe('comfortable')
    await expect(row.getByRole('img', { name: 'Done' })).toBeVisible()
    await row.screenshot({ path: shotPath('setup-look', 'setup-look.png') })
  } finally { await call(env, 'POST', '/api/onboarding/complete') }
})

test('a Bot asked in plain words makes a theme and switches to it, after the card', async ({ page, env, theme }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'restyle': { match: 'make me a warm theme', steps: [{ tool: 'tool_search', input: { query: 'make a theme for the app' } }, { tool: 'restyle_app', input: { name: 'Warm Dusk', appearance: 'dark', canvas: '#201a17', accent: '#faa06e' } }] } }))
  const was = await saved(env)
  try {
    // The default level acts on its own; "Ask first" is where the card shows.
    await call(env, 'PUT', '/api/settings', { ...was, autonomyOverride: true, assistant: { ...was.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(was.approvalModes).map((k) => [k, 'needs-approval'])) })
    const bot = await call(env, 'POST', '/api/agents', { name: 'Stylist' })
    await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, text: 'make me a warm theme', messageId: crypto.randomUUID() })
    const cards = async () => (await call(env, 'GET', '/api/approvals')) as { approvalId: string; actionHash: string; toolName: string }[]
    await expect.poll(async () => (await cards()).map((c) => c.toolName)).toContain('restyle_app')
    expect((await attrs(page)).id).toBe(theme)
    const card = (await cards()).find((c) => c.toolName === 'restyle_app')!
    await call(env, 'POST', `/api/approvals/${card.approvalId}/resolve`, { resolution: 'allow-once', actionHash: card.actionHash })
    await expect.poll(async () => (await attrs(page)).id).toBe('custom-env-warm-dusk')
    await appearance(page)
    await expect(page.getByRole('group', { name: 'Your themes' }).getByRole('button', { name: 'Use Warm Dusk for dark mode' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    writeFileSync(env.fakeScript, before)
    await call(env, 'PUT', '/api/settings', { ...(await saved(env)), autonomyOverride: was.autonomyOverride, assistant: was.assistant, approvalModes: was.approvalModes })
  }
})

test('screenshots of Appearance and the picker at 1440 and 900', async ({ page, env, theme }) => {
  await call(env, 'PUT', '/api/settings', { ...(await saved(env)), customThemes: [MINE] })
  await page.reload(); await page.locator('.rail').waitFor()
  await appearance(page)
  for (const w of [1440, 900]) {
    await setMainSize(env.app, page, w, 900)
    await page.getByRole('radiogroup', { name: 'Mode' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    await page.screenshot({ path: shotPath('setup-look', `appearance-top-${w}-${theme}.png`) })
    await page.getByRole('group', { name: 'Your themes' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: shotPath('setup-look', `appearance-own-${w}-${theme}.png`) })
    await page.getByRole('img', { name: 'Font preview' }).scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Replay panel animation preview' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: shotPath('setup-look', `appearance-type-${w}-${theme}.png`) })
    await page.keyboard.press('Escape') // out of Settings: the chord stands down under a dialog
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden()
    await page.keyboard.press('ControlOrMeta+Alt+a')
    await expect(page.getByRole('dialog', { name: 'Change theme' })).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: shotPath('setup-look', `picker-${w}-${theme}.png`) })
    await page.keyboard.press('Escape')
    await appearance(page)
  }
})
