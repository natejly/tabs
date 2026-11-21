import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { boxOf, expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import type { Page } from '@playwright/test'

// PHASE=before runs the same assertions on the old build only to name the shots; they are expected to fail there.
const SHOTS = process.env.POLISH_SHOTS_DIR
const shot = async (page: Page, name: string, project: string) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}-${process.env.PHASE ?? 'after'}-${project}.png`) })
}

const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer textarea')).toBeVisible()
}

test('A13: a send while the server is down says so and keeps the draft', async ({ page }, info) => {
  await openBot(page, 'Bot 01')
  await page.evaluate(() => {
    const real = window.fetch.bind(window)
    ;(window as any).__realFetch = real
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(typeof input === 'string' || input instanceof URL ? input : input.url).includes('/api/sendPrompt')) throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
  })
  try {
    const box = page.locator('.composer textarea')
    await box.fill('hello while down')
    await box.press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: "can't reach its server" })).toBeVisible()
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    await expect(box).toHaveValue('hello while down')
    await shot(page, 'a13-offline-send', info.project.name)
  } finally { await page.evaluate(() => { window.fetch = (window as any).__realFetch }) }
})

test('A15.1: Voice row keeps "Play sample" inside its card', async ({ page }, info) => {
  await openSettingsPage(page, 'General')
  const row = page.locator('[data-setting="voice.voice"]')
  await row.scrollIntoViewIfNeeded()
  // A long voice name (OpenAI or a Mac voice with its locale) is what pushed the button out of the card.
  await row.locator('select').evaluate((el: HTMLSelectElement) => { const o = new Option('Samantha Extra Long Voice Name With Locale (en-US)', 'x'); el.add(o); el.value = 'x' })
  const btn = row.getByRole('button', { name: 'Play sample' })
  await expect(btn).toBeVisible()
  await shot(page, 'a15-1-voice-row', info.project.name)
  const [b, r] = [await boxOf(btn), await boxOf(row)]
  expect(b.x + b.width, 'Play sample inside the row').toBeLessThanOrEqual(r.x + r.width + 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('A15.2: typed reply card has one Send and a labelled close button', async ({ page, env }, info) => {
  const before = readFileSync(env.fakeScript, 'utf8') // the fake provider reads the script per turn (journeys.spec does the same)
  writeFileSync(env.fakeScript, JSON.stringify({ polish: { match: 'polish quiz', tool: 'ask_owner', input: { title: 'Which tools may I use?', multi: true, options: [{ id: 'g', label: 'Gmail' }, { id: 'c', label: 'Calendar' }] } }, ...JSON.parse(before) }))
  try {
  await openBot(page, 'Throwaway')
  await page.locator('.composer textarea').fill('polish quiz')
  await page.locator('.composer button.send').click()
  const card = page.locator('.transcript .wg-card').filter({ hasText: 'Which tools may I use?' }).last()
  await expect(card).toBeVisible({ timeout: 20_000 })
  await expect(card.getByRole('button', { name: 'Send', exact: true })).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
  await card.getByRole('checkbox', { name: 'Gmail' }).check()
  await expect(card.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  const close = card.getByRole('button', { name: 'Dismiss' })
  await expect(close).toBeVisible()
  await expect(close).toHaveText(/\S/) // a visible word, not a lone glyph
  await shot(page, 'a15-2-typed-card', info.project.name)
  await close.click()
  } finally { writeFileSync(env.fakeScript, before) }
})

test('A15.3: first-run wizard model step puts focus on a control @quarantine', async ({ page }, info) => {
  const status = { show: false, done: true, detected: { models: false, google: false, phone: false, bot: false }, wizardStep: 'welcome', wizardSkipped: [], templates: [] }
  await stubApi(page, /^\/api\/onboarding(\/progress|\/reset|\/complete)?$/, () => ({ json: status }))
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'General')
  await page.getByRole('button', { name: 'Set up again' }).click()
  const dlg = page.locator('[role="dialog"]')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: /^(Continue|Save and continue)$/ }).click()
  await expect(dlg.getByText(/needs a model/)).toBeVisible()
  await shot(page, 'a15-3-wizard-models', info.project.name)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]') && document.activeElement !== document.body), { message: 'focus is on a control inside the wizard' }).toBe(true)
  await dlg.getByRole('button', { name: 'Skip setup' }).click()
})

test('A15.4: a tall draft keeps the controls on the bottom row', async ({ page }, info) => {
  await openBot(page, 'Bot 01')
  const area = page.locator('.composer textarea')
  await area.fill(Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n'))
  await expect.poll(async () => (await boxOf(area)).height).toBeGreaterThan(100)
  await shot(page, 'a15-4-tall-draft', info.project.name)
  const [t, s] = [await boxOf(area), await boxOf(page.locator('.composer button.send'))]
  expect(s.y + s.height, 'send button sits at the bottom of the textarea').toBeGreaterThanOrEqual(t.y + t.height - 12)
  await area.fill('')
})
