import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// A give-up reply stays on screen when the nudged retry succeeds or fails. The fake model answers the prompt with give-up text, then the nudge note ("Do not give up yet") with the scripted retry.
const GIVE_UP = "I can't do that."
let before = ''
let nextBot = 0 // each test works in its own Bot so a turn never leaks into the next
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const script = (env: { fakeScript: string }, retry: Record<string, unknown>) =>
  writeFileSync(env.fakeScript, JSON.stringify({
    'nk-first': { match: 'nudge keep reply', tool: 'calendar_list', input: {}, reply: GIVE_UP },
    'nk-retry': { match: 'do not give up yet', tool: 'calendar_list', input: {}, ...retry },
    ...JSON.parse(before),
  }, null, 2))

async function ask(page: Page) {
  const name = `Bot ${String(5 + (nextBot++ % 20)).padStart(2, '0')}`
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(name); await page.keyboard.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .composer:visible`)).toHaveCount(1)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('nudge keep reply'); await box.press('Enter')
}
const said = (page: Page, t: string) => page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: t })

test.beforeEach(async ({ page }) => { await page.evaluate(async () => { try { await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } }) })

test('give-up reply stays when the nudged retry succeeds', async ({ page, env }) => {
  script(env, { reply: 'Found another way.' })
  await ask(page)
  await expect(said(page, 'Found another way.')).toHaveCount(1, { timeout: 30_000 })
  await expect(said(page, GIVE_UP)).toHaveCount(1) // nudge fired, give-up still visible
})

test('give-up reply stays next to the error when the nudged retry fails', async ({ page, env }) => {
  script(env, { failWith: 'Scripted retry failure' })
  await ask(page)
  const err = page.locator('.error-entry') // the turn's error entry, rendered as a plain sentence outside Dev mode
  await expect(err).toHaveCount(1, { timeout: 30_000 })
  await expect(err).toBeVisible()
  await expect(said(page, GIVE_UP)).toBeVisible() // after the error landed
  await expect(said(page, GIVE_UP)).toHaveCount(1)
})
