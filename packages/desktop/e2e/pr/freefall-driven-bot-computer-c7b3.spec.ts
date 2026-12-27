import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openBotChat, SHOWN_CHAT, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/**
 * Screen agent: off until the Labs switch is on; then `/screenagent <task>` in a Bot's chat posts a run card the owner can follow.
 * No Bot computer runs here (the e2e server is sealed), so the run ends at once with "The computer is off" and the card that starts it: the
 * loop itself is covered by the server tests (plugins/screenagent/*.test.ts) and the opt-in live test.
 */
const send = async (page: Page, text: string) => {
  const box = page.locator(`${SHOWN_CHAT} .composer:visible textarea`)
  await box.fill(text)
  await box.press('Enter')
}
const call = (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })

test('Screen agent is off by default, turns on in Labs, and /screenagent posts a run card in the Bot chat', async ({ page, env }, info) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  // The scripted Bot does what the plugin tells a real one to do: call screenagent_run.
  writeFileSync(env.fakeScript, JSON.stringify({ ff: { match: 'e2e ff press', tool: 'screenagent_run', input: { task: 'paraphrased' } }, ...JSON.parse(before) }, null, 2))
  try {
    const bots = (await (await call(env, 'GET', '/api/agents')).json()) as { id: string; name: string }[]
    const bot = bots.find((a) => a.name === 'Bot 11')!
    // Off: the API refuses and says where the switch is.
    const off = await call(env, 'POST', '/api/screenagent/runs', { agentId: bot.id, task: 'e2e ff press the button' })
    expect(off.status).toBe(403)
    expect(((await (await call(env, 'GET', '/api/screenagent/runs')).json()) as { runs: unknown[] }).runs).toEqual([])

    await openBotChat(page, 'Bot 11') // first, so closing Settings lands back in this chat
    const composer = page.locator('.composer textarea[placeholder^="Message Bot 11"]')
    const offered = page.getByRole('listbox', { name: 'Commands' }).getByRole('option', { name: /^\/screenagent/ })
    // While it is off the command is not on the list ("/screen", next to it, is).
    await composer.fill('/screen')
    await expect(page.getByRole('listbox', { name: 'Commands' }).getByRole('option').first()).toBeVisible()
    await expect(offered).toHaveCount(0)
    await composer.fill('')

    // Settings > Labs: the switch is there, off, and turns it on.
    await openSettingsPage(page, 'Labs')
    const row = page.locator('[data-setting="labs.screenagent"]')
    await expect(row).toContainText('Screen agent')
    await expect(row).not.toContainText('unverified')
    const sw = row.getByRole('switch')
    await expect(sw).not.toBeChecked()
    await sw.click()
    await expect(sw).toBeChecked()
    await page.screenshot({ path: info.outputPath('labs.png') })
    await expect.poll(async () => ((await (await call(env, 'GET', '/api/settings')).json()) as { plugins?: { screenagent?: { enabled?: boolean } } }).plugins?.screenagent?.enabled).toBe(true)

    // The owner's command, typed in the Bot's own chat.
    await page.getByRole('button', { name: 'Close settings' }).click()
    if (!(await composer.waitFor({ timeout: 5000 }).then(() => true, () => false))) await openBotChat(page, 'Bot 11')
    await composer.fill('/screena')
    await expect(offered).toBeVisible()
    await send(page, '/screenagent e2e ff press the button')
    const chat = page.locator(`${SHOWN_CHAT} .transcript:visible`)
    const card = chat.getByLabel('Screen agent run')
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(card).toContainText('e2e ff press the button') // the task as typed, not the model's paraphrase
    await expect(card).toContainText('The computer is off', { timeout: 30_000 })
    await expect(chat.getByText('The computer is off', { exact: true })).toHaveCount(1) // said once, on the card
    await expect(card.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    await expect(chat.getByRole('button', { name: 'Start the computer' })).toHaveCount(1) // the owner's way to go on
    await page.screenshot({ path: info.outputPath('run.png') })
    // The API shows the same run to any client.
    const runs = ((await (await call(env, 'GET', `/api/screenagent/runs?agentId=${bot.id}`)).json()) as { runs: { status: string; task: string; by: string }[] }).runs
    expect(runs[0]).toMatchObject({ status: 'off', task: 'e2e ff press the button', by: 'owner' })
  } finally {
    writeFileSync(env.fakeScript, before)
    const cur = (await (await call(env, 'GET', '/api/settings')).json()) as { plugins?: Record<string, unknown> }
    await call(env, 'PUT', '/api/settings', { ...cur, plugins: { ...cur.plugins, screenagent: { enabled: false } } })
  }
})
