import { expect, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// The Inbox row and the resolved line name the Bot's own computer, never the raw gate title "Run a command on Boathouse's computer".
async function say(page: Page, text: string, bot?: string) {
  if (bot) { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(bot); await page.keyboard.press('Enter') }
  await expect(page.locator(`${SHOWN_CHAT} .composer`)).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}

test('a write approval reads "Write a file on <Bot>\'s computer" in the Inbox and the resolved line @quarantine', async ({ page, env }) => {
  const BOT = 'Bot 12'
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ u3: { match: 'u3 write', tool: 'box_write_file', input: { path: 'u3.txt', content: 'hi' } }, ...JSON.parse(before) }, null, 2))
  const s = await call('GET', '/api/settings')
  try {
    await call('PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await say(page, 'u3 write', BOT)
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 30_000 })
    await page.locator('.rail-bell, .rail-inbox').first().click()
    await expect(page.locator('.inbox-row', { hasText: `Write a file on ${BOT}'s computer` })).toBeVisible()
    await expect(page.locator('.inbox-row', { hasText: 'Run a command on' })).toHaveCount(0)
    await say(page, 'let me answer in my own words', BOT)
    await expect(page.locator(`${SHOWN_CHAT} .approval-line`)).toHaveText(`Skipped. You replied in chat: Write a file on ${BOT}'s computer`, { timeout: 30_000 })
  } finally {
    writeFileSync(env.fakeScript, before)
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride })
  }
})
