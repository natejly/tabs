import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '../fixtures'

// The fake provider scripts one tool per prompt, so "a same-tool retry that succeeds" is covered by the unit tests (failedSteps); `browse` needs an OpenAI key, so it is unit-covered too.
const ENTRIES = {
  'u4-chrome': { match: 'u4 chrome', tool: 'chrome', input: { action: 'tabs_list' } },
  'u4-ask': { match: 'u4 ask', tool: 'ask_owner', input: { title: 'Archive these 14 emails?' } },
}
let before = ''
let saved: Record<string, unknown> | undefined
const api = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) =>
  (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<Record<string, unknown>>

test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...ENTRIES, ...JSON.parse(before) }, null, 2))
  const s = await api(env, 'GET', '/api/settings')
  saved = { autonomy: s.autonomy, autonomyOverride: s.autonomyOverride }
  await api(env, 'PUT', '/api/settings', { ...s, autonomy: 'high', autonomyOverride: false }) // the guard only fires at high autonomy
})
test.afterEach(async ({ env }) => {
  writeFileSync(env.fakeScript, before)
  if (saved) await api(env, 'PUT', '/api/settings', { ...(await api(env, 'GET', '/api/settings')), ...saved })
})

// Each test gets its own new Bot: the seeded Bots are shared with every other spec on this worker (feat-chat-activity cycles through Bot 05-24 with a failing calendar_list), so a leftover failed-step footer or finished turn would answer for ours.
const freshBot = async (env: { url: string; token: string }, name: string) => {
  const bot = (await api(env, 'POST', '/api/agents', { name: `${name} ${Date.now()}` })) as { id: string; name: string }
  // A new Bot starts its own setup turn; let it finish so it cannot swallow or interleave with ours.
  await expect.poll(async () => (((await api(env, 'GET', `/api/agents/${bot.id}/transcript?limit=20`)) as unknown as { entries: { body: { kind: string } }[] }).entries ?? []).some((e) => e.body.kind === 'assistant_text'), { timeout: 30_000 }).toBe(true)
  return bot
}

async function ask(page: Page, bot: string, text: string) {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill(bot); await page.keyboard.press('Enter')
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()
  await box.fill(text); await box.press('Enter')
}

test('chrome with no extension: the footer says why, in plain words', async ({ page, env }) => {
  await ask(page, (await freshBot(env, 'U4 chrome')).name, 'u4 chrome')
  const foot = page.locator('.failed-steps')
  await expect(foot).toHaveCount(1, { timeout: 30_000 })
  await foot.locator('.tool-group-head').click()
  const body = foot.locator('.tool-group-body')
  await expect(body).toContainText("Chrome isn't connected")
  await expect(body).toContainText("Couldn't finish using the browser")
  await expect(body).not.toContainText('Something went wrong')
  await expect(body).not.toContainText('Used the browser')
  mkdirSync('/tmp/bh-u4-shots', { recursive: true })
  await foot.screenshot({ path: '/tmp/bh-u4-shots/footer.png' })
})

test('ask_owner on a reversible change at high autonomy: no failed step, no card', async ({ page, env }) => {
  const bot = await freshBot(env, 'U4 ask')
  await ask(page, bot.name, 'u4 ask')
  // Positive evidence the guard ran and the turn ended: the footer is hidden while a turn is live, so absence alone proves nothing.
  const id = bot.id
  await expect.poll(async () => {
    const t = (await api(env, 'GET', `/api/agents/${id}/transcript?limit=100`)) as unknown as { entries: { body: { kind: string; name?: string; status?: string; output?: string } }[] }
    const bodies = t.entries.map((e) => e.body)
    const at = bodies.findIndex((b) => b.kind === 'tool_call' && b.name === 'ask_owner' && b.status === 'done' && b.output?.startsWith('Reversible and in scope'))
    return at >= 0 && bodies.slice(at + 1).some((b) => b.kind === 'assistant_text')
  }, { timeout: 30_000 }).toBe(true)
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('.failed-steps')).toHaveCount(0)
  await expect(page.getByText('Archive these 14 emails?')).toHaveCount(0)
})
