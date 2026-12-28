import { readFileSync, writeFileSync } from 'node:fs'
import { call } from '../chatfix'
import { expect, SHOWN_CHAT, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { showChat } from '../stage'

// Failure follow-up on the real throwaway server: the switch for automatic retries is off until the owner turns it on, and a failed reply leaves one card whose Try again answers the same message.
const saved = async (env: { url: string; token: string }): Promise<unknown> => (await call(env, 'GET', '/api/settings')).plugins?.failures?.autoRetry
const NAME = 'Try failed work again by itself'

test('Settings > General: automatic retries are off, say what they cost, and the switch is saved', async ({ page, env }) => {
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: NAME })
  await expect(sw).not.toBeChecked()
  await expect(page.locator('[data-setting="autonomy.retry"]')).toContainText('paid model time while you are away')
  expect((await saved(env)) ?? false).toBe(false)
  await sw.click()
  await expect(sw).toBeChecked()
  await expect.poll(() => saved(env)).toBe(true)
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'General')
  await expect(page.getByRole('switch', { name: NAME })).toBeChecked()
  await page.getByRole('switch', { name: NAME }).click()
  await expect.poll(() => saved(env)).toBe(false)
})

test('a failed reply gets one card with the cause; nothing is retried by itself, and Try again answers the same message', async ({ page, env }) => {
  test.setTimeout(150_000)
  const was = readFileSync(env.fakeScript, 'utf8')
  const answer = (entry: object) => writeFileSync(env.fakeScript, JSON.stringify({ flaky: { match: 'weekly numbers', tool: '', input: {}, ...entry }, ...JSON.parse(was) }))
  answer({ failWith: 'overloaded_error: no answer' })
  try {
    const bot = await call(env, 'POST', '/api/agents', { name: 'Follow up Bot' })
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.locator('.rail').getByRole('button', { name: 'Follow up Bot', exact: true }).click()
    await showChat(page)
    const chat = page.locator(SHOWN_CHAT)
    await call(env, 'POST', '/api/sendPrompt', { agentId: bot.id, text: 'weekly numbers please', messageId: crypto.randomUUID() })
    const card = chat.locator('.wg', { hasText: 'Follow up Bot\'s reply failed' })
    await expect(card).toHaveCount(1, { timeout: 90_000 }) // the plugin looks every 15 s, after the model client's own tries
    await expect(card.getByRole('button', { name: 'Remind me in 1 hour' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    const issue = async () => ((await call(env, 'GET', '/api/failures')).items as { agentId: string; status: string; retries: number; retryAt?: number }[]).find((i) => i.agentId === bot.id)
    expect(await issue()).toMatchObject({ status: 'open', retries: 0 })
    expect((await issue())!.retryAt).toBeUndefined()

    answer({ reply: 'The numbers are up four percent.' })
    await card.getByRole('button', { name: 'Try again' }).click()
    await expect(chat.locator('.assistant', { hasText: 'The numbers are up four percent.' })).toBeVisible({ timeout: 30_000 })
    await expect(chat.locator('.bubble.user', { hasText: 'weekly numbers please' })).toHaveCount(1) // answered, not sent again
    await expect(card.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await expect.poll(async () => (await issue())?.status).toBe('resolved')
  } finally { writeFileSync(env.fakeScript, was) }
})
