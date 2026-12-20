import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { boxOf, expect, stubApi, test, shownChat, SHOWN_CHAT } from '../fixtures'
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
  await expect(shownChat(page).box).toBeVisible()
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
    const box = shownChat(page).box
    await box.fill('hello while down')
    await box.press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: "can't reach its server" })).toBeVisible()
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    await expect(box).toHaveValue('hello while down')
    await shot(page, 'a13-offline-send', info.project.name)
  } finally { await page.evaluate(() => { window.fetch = (window as any).__realFetch }) }
})

test('A15.2: typed reply card has one Send and a labelled close button', async ({ page, env }, info) => {
  const before = readFileSync(env.fakeScript, 'utf8') // the fake provider reads the script per turn (journeys.spec does the same)
  writeFileSync(env.fakeScript, JSON.stringify({ polish: { match: 'polish quiz', tool: 'ask_owner', input: { title: 'Which tools may I use?', multi: true, options: [{ id: 'g', label: 'Gmail' }, { id: 'c', label: 'Calendar' }] } }, ...JSON.parse(before) }))
  try {
  await openBot(page, 'Throwaway')
  await shownChat(page).box.fill('polish quiz')
  await page.locator(`${SHOWN_CHAT} .composer button.send`).click()
  const card = page.locator(`${SHOWN_CHAT} .transcript .wg-card`).filter({ hasText: 'Which tools may I use?' }).last()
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

test('A15.4: a tall draft keeps the controls on the bottom row', async ({ page }, info) => {
  await openBot(page, 'Bot 01')
  const area = shownChat(page).box
  await area.fill(Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n'))
  await expect.poll(async () => (await boxOf(area)).height).toBeGreaterThan(100)
  await shot(page, 'a15-4-tall-draft', info.project.name)
  const [t, s] = [await boxOf(area), await boxOf(page.locator(`${SHOWN_CHAT} .composer button.send`))]
  expect(s.y + s.height, 'send button sits at the bottom of the textarea').toBeGreaterThanOrEqual(t.y + t.height - 12)
  await area.fill('')
})
