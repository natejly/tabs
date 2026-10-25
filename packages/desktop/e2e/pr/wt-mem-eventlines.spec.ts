import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

test('a new routine shows a centered line in normal chat and opens it', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script.eventline = { match: 'eventline morning digest', tool: 'routine_create', input: { name: 'Morning digest', prompt: 'Summarize overnight.', cron: '0 9 * * *' } }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await page.locator('.rail-bot').first().click()
    const box = page.locator('.composer textarea')
    await box.fill('eventline morning digest')
    await box.press('Enter')
    const line = page.locator('.transcript button.sysline', { hasText: 'Morning digest' })
    await expect(line).toHaveText('New routine “Morning digest”', { timeout: 20_000 })
    await expect(page.locator('.transcript .assistant', { hasText: 'New routine' })).toHaveCount(0)
    await line.click()
    await expect(page.getByRole('heading', { name: 'Routines' })).toBeVisible()
    await expect(page.getByText('Morning digest', { exact: true })).toBeVisible()
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})
