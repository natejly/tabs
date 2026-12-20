import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// A typed reply to an ask_owner card closes it (the turn already ended), and a questions card has no Yes/No.
let before = ''
let nextBot = 0 // each test works in its own Bot
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8') })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

const script = (env: { fakeScript: string }, input: Record<string, unknown>) =>
  writeFileSync(env.fakeScript, JSON.stringify({ 'u2-ask': { match: 'u2 ask owner', tool: 'ask_owner', input }, ...JSON.parse(before) }, null, 2))

async function say(page: Page, text: string, bot?: string) {
  if (bot) { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(bot); await page.keyboard.press('Enter') }
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
const bot = () => `Bot ${String(5 + (nextBot++ % 20)).padStart(2, '0')}`

test('typing instead of tapping closes a confirm card', async ({ page, env }) => {
  script(env, { title: 'Ship the u2 change?', confirm: { label: 'Ship it' } })
  await say(page, 'u2 ask owner', bot())
  const yes = page.getByRole('button', { name: 'Ship it' })
  await expect(yes).toBeVisible({ timeout: 30_000 })
  await say(page, 'let me answer in my own words')
  await expect(page.getByText('Skipped. You replied in chat')).toBeVisible({ timeout: 30_000 })
  await expect(yes).toHaveCount(0)
})

test('a questions card shows its options in the chat, with no Yes or No', async ({ page, env }) => {
  script(env, { title: 'Which u2 flavor?', questions: [{ id: 'f', question: 'Flavor?', options: [{ label: 'Plain' }, { label: 'Spicy' }] }] })
  await say(page, 'u2 ask owner', bot())
  await expect(page.getByText('Flavor?').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /^(Yes|No)$/ })).toHaveCount(0)
})
