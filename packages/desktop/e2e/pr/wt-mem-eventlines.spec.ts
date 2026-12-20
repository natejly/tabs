import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, openBotChat, shownChat, SHOWN_CHAT } from '../fixtures'

test('a new routine shows a centered line in normal chat and opens it', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script.eventline = { match: 'eventline morning digest', tool: 'routine_create', input: { name: 'Morning digest', prompt: 'Summarize overnight.', cron: '0 9 * * *' } }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  // Own Bot: the first rail Bot is shared and other specs (wt-iconround) leave assistant replies in it, so the "no assistant text says New routine" check saw several.
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const id = (await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'Eventline Bot' }) })).json() as { id: string }).id
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBotChat(page, 'Eventline Bot')
    const box = shownChat(page).box
    await box.fill('eventline morning digest')
    await box.press('Enter')
    const line = page.locator(`${SHOWN_CHAT} .transcript button.sysline`)
    await expect(line).toHaveText('New routine “Morning digest”', { timeout: 20_000 })
    // filter+count, not not.toContainText: the greeting and the "Done." reply are separate .assistant nodes, and a negated text check on several nodes is a strict-mode violation
    await expect(page.locator(`${SHOWN_CHAT} .transcript .assistant`).filter({ hasText: 'New routine' })).toHaveCount(0)
    await line.click()
    await expect(page.getByTestId('bot-settings').getByRole('heading', { name: 'Routines' })).toBeVisible() // Details also has a Routines status heading
    await expect(page.getByTestId('bot-settings').getByText('Morning digest', { exact: true })).toBeVisible()
  } finally {
    writeFileSync(env.fakeScript, raw)
    await fetch(`${env.url}/api/agents/${id}`, { method: 'DELETE', headers: h })
  }
})
