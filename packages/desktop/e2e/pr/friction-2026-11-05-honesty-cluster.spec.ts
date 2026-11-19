import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

// The fake provider scripts one tool per prompt, so "a retry that succeeds" is covered by the unit tests (failedSteps); here a failing turn and a succeeding turn.
const ENTRIES = {
  'honesty-fail': { match: 'honesty fail', tool: 'file_read', input: { path: 'honesty/missing-note.md' } },
  'honesty-ok': { match: 'honesty ok', tool: 'file_list', input: {} },
}
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
})
test.afterEach(({ env }) => writeFileSync(env.fakeScript, before))

async function ask(page: Page, bot: string, text: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(bot); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()
  await box.fill(text); await box.press('Enter')
}

test('plain chat: a failed tool step shows a quiet "1 step failed" footer; a turn that succeeds shows none @quarantine', async ({ page }) => {
  await ask(page, 'Bot 07', 'honesty fail')
  const foot = page.locator('.failed-steps')
  await expect(foot).toHaveCount(1, { timeout: 30_000 })
  const head = foot.locator('.tool-group-head')
  await expect(head).toHaveText('1 step failed')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(foot.locator('.badge')).toHaveCount(0)
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(foot.locator('.tool-group-body')).toContainText(/\S/)

  await ask(page, 'Bot 08', 'honesty ok')
  await expect(page.locator('.transcript')).toContainText('honesty ok', { timeout: 30_000 })
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('.failed-steps')).toHaveCount(0)
})
