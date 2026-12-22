import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openBotChat, SHOWN_CHAT, test } from '../fixtures'

/**
 * Freefall screen agent: off until the Labs switch is on; then `/freefall <task>` in a Bot's chat posts a run card the owner can follow.
 * No container runs here (the e2e server is sealed), so the run ends at its first look with "no screen": the loop itself is covered by the
 * server tests (plugins/freefall/*.test.ts) and the opt-in live test.
 */
const send = async (page: Page, text: string) => {
  const box = page.locator(`${SHOWN_CHAT} .composer:visible textarea`)
  await box.fill(text)
  await box.press('Enter')
}
const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })

test('Freefall is off by default, turns on in Labs, and /freefall posts a run card in the Bot chat', async ({ page, env }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  // The scripted Bot does what the plugin tells a real one to do: call freefall_run.
  writeFileSync(env.fakeScript, JSON.stringify({ ff: { match: 'e2e ff press', tool: 'freefall_run', input: { task: 'paraphrased' } }, ...JSON.parse(before) }, null, 2))
  try {
    const bots = (await (await call(env, 'GET', '/api/agents')).json()) as { id: string; name: string }[]
    const bot = bots.find((a) => a.name === 'Bot 03')!
    // Off: the API refuses and says where the switch is.
    const off = await call(env, 'POST', '/api/freefall/runs', { agentId: bot.id, task: 'e2e ff press the button' })
    expect(off.status).toBe(403)
    expect(((await (await call(env, 'GET', '/api/freefall/runs')).json()) as { runs: unknown[] }).runs).toEqual([])

    // Settings > Labs: the switch is there, off, and turns it on.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.set-nav').getByRole('tab', { name: 'Labs', exact: true }).click()
    const row = page.locator('[data-setting="labs.freefall"]')
    await expect(row).toContainText('Freefall screen agent (unverified)')
    const sw = row.getByRole('switch')
    await expect(sw).not.toBeChecked()
    await sw.click()
    await expect(sw).toBeChecked()
    await expect.poll(async () => ((await (await call(env, 'GET', '/api/settings')).json()) as { plugins?: { freefall?: { enabled?: boolean } } }).plugins?.freefall?.enabled).toBe(true)

    // The owner's command, typed in the Bot's own chat.
    await openBotChat(page, 'Bot 03')
    await send(page, '/freefall e2e ff press the button')
    const chat = page.locator(`${SHOWN_CHAT} .transcript:visible`)
    const card = chat.getByLabel('Freefall run')
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(card).toContainText('e2e ff press the button') // the task as typed, not the model's paraphrase
    await expect(card).toContainText('Failed', { timeout: 30_000 }) // no Bot computer in the sealed server
    await expect(card.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    // The API shows the same run to any client.
    const runs = ((await (await call(env, 'GET', `/api/freefall/runs?agentId=${bot.id}`)).json()) as { runs: { status: string; task: string; by: string }[] }).runs
    expect(runs[0]).toMatchObject({ status: 'error', task: 'e2e ff press the button', by: 'owner' })
  } finally {
    writeFileSync(env.fakeScript, before)
    const cur = (await (await call(env, 'GET', '/api/settings')).json()) as { plugins?: Record<string, unknown> }
    await call(env, 'PUT', '/api/settings', { ...cur, plugins: { ...cur.plugins, freefall: { enabled: false } } })
  }
})
