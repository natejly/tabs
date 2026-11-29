import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, openBotChat, test } from '../fixtures'
import { call } from '../chatfix'
import { PANE, openStagePanel, showChat } from '../stage'

const SHOTS = process.env.SHOTS_DIR // optional: the QA screenshot folder (not committed)

const send = async (page: Page, text: string) => {
  const box = page.locator('.composer textarea')
  await box.fill(text)
  await box.press('Enter')
}

deleteBotsItCreates()

test('Details lists this chat\'s subagents as cards: running and done, live, opening, none without', async ({ page, env }, info) => {
  await call(env, 'POST', '/api/agents', { name: 'Cards Bot' })
  await call(env, 'POST', '/api/agents', { name: 'Bare Bot' })
  await page.reload()
  await page.locator('.rail').waitFor()
  // Two background subagents: the slow one holds until the test ends, the quick one answers at once.
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'cards-parent': { match: 'start two helpers', steps: [
      { tool: 'task', input: { description: 'Slow research', prompt: 'slowhelper please dig deep', background: true } },
      { tool: 'task', input: { description: 'Quick lookup', prompt: 'quickhelper please answer', background: true } },
    ] },
    'cards-slow': { match: 'slowhelper', reply: 'Still digging.', holdMs: 600_000 },
    'cards-quick': { match: 'quickhelper', reply: 'Found it.' },
  }, null, 2))
  try {
    await openBotChat(page, 'Cards Bot')
    await send(page, 'start two helpers')
    await openStagePanel(page, 'Details')
    const pane = page.locator(PANE)
    const cards = pane.getByTestId('subagent-card')
    await expect(pane.getByRole('heading', { name: 'Subagents' })).toBeVisible({ timeout: 30_000 })
    await expect(cards).toHaveCount(2, { timeout: 30_000 }) // both jobs are queued by the turn, which a loaded machine takes a while to run
    const slow = cards.filter({ hasText: 'Slow research' })
    const quick = cards.filter({ hasText: 'Quick lookup' })
    await expect(quick).toHaveAttribute('data-state', 'done', { timeout: 30_000 }) // live: no refresh
    await expect(slow).toHaveAttribute('data-state', 'running')
    await expect(cards.first()).toContainText('Slow research') // running first
    await expect(slow.getByRole('button', { name: 'Stop' })).toBeVisible()
    await expect(quick.getByRole('button', { name: 'Stop' })).toHaveCount(0)
    await expect(slow.locator('svg').first()).toBeVisible() // its Crewmate
    await expect(quick.locator('svg').first()).toBeVisible()
    await expect(pane.getByText(/Check: /)).toHaveCount(0) // each job's internal check-in routine is not an owner routine
    await expect(pane.getByRole('button', { name: /^Subagents/ })).toHaveCount(0) // the old "Subagents · N" row is gone
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true })
      await page.waitForTimeout(800)
      await page.screenshot({ path: join(SHOTS, `cards-${info.project.name}.png`) })
    }
    await slow.getByRole('button', { name: /Slow research/ }).click() // opens its own tab
    await expect(page.getByRole('region', { name: /Conversation: Slow research/ })).toBeVisible()

    await openStagePanel(page, 'Details')
    await slow.getByRole('button', { name: 'Stop' }).click() // cancelled work is hidden, like everywhere else
    await expect(cards).toHaveCount(1)

    await showChat(page) // narrow window: the panel covers the chat
    await openBotChat(page, 'Bare Bot')
    await openStagePanel(page, 'Details')
    await expect(page.locator(PANE).getByRole('heading', { name: 'Subagents' })).toHaveCount(0)
    await expect(page.locator(PANE).getByTestId('subagent-card')).toHaveCount(0)
  } finally {
    writeFileSync(env.fakeScript, before)
  }
})
