import type { Page, TestInfo } from '@playwright/test'
import { deleteBotsItCreates, expect, openBotChat, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// A routine on a Claude-plan Bot cannot run in the background. The card says so with a select of API-key models and a Save that
// sets the Background model, then Try again. The fake provider stands in for the plan client (providers/fake.ts): no real claude, no network.
deleteBotsItCreates()

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const shot = async (page: Page, info: TestInfo, name: string) => {
  const dir = process.env.BMP_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` })
}
/** A Bot on a plan model with a routine that has already failed once. */
async function failedRoutine(env: Env, page: Page, name: string) {
  const bot = await call(env, 'POST', '/api/agents', { name })
  await call(env, 'PATCH', `/api/agents/${bot.id}`, { model: 'claude-cli:claude-opus-5-5' })
  const r = await call(env, 'POST', '/api/routines', { agentId: bot.id, name: `${name} digest`, prompt: 'summarise', trigger: { kind: 'cron', cron: '0 9 * * 1' } })
  await call(env, 'POST', `/api/routines/${r.id}/run`)
  await expect.poll(async () => (await call(env, 'GET', `/api/routines?agentId=${bot.id}`))[0]?.lastResult?.outcome, { timeout: 20_000 }).toBe('error')
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, name)
  return { bot, routine: r as { id: string } }
}
const outcome = async (env: Env, botId: string) => (await call(env, 'GET', `/api/routines?agentId=${botId}`))[0]?.lastResult

test.describe('with an API key', () => {
  test.afterEach(async ({ env }) => { await call(env, 'PUT', '/api/settings', { reviewerModel: 'anthropic:claude-haiku-5-5' }) })

  test('a failed routine card offers the API-key models, preselected; Use and run now saves and the routine runs', async ({ page, env }, info) => {
    const { bot } = await failedRoutine(env, page, 'Plan Bot A')
    const card = page.locator('[data-testid="background-fix"]').first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText("Plan Bot A digest didn't run", { exact: true })).toBeVisible()
    await expect(page.getByText("Your Claude plan only runs chats you're in. Pick a model for background work:", { exact: true })).toBeVisible() // whole sentence, no ellipsis
    await expect(page.getByText(/stopped:|can't run its routine/)).toHaveCount(0) // the card is the one message
    await expect(page.getByRole('button', { name: 'Run now', exact: true })).toHaveCount(0)
    const select = card.getByRole('combobox', { name: 'Background model' })
    const { suggested, options } = await call(env, 'GET', '/api/providers/background-model')
    expect(options.length).toBeGreaterThan(1)
    expect(options.every((o: { id: string }) => !/^(claude-cli|opencode):/.test(o.id))).toBe(true)
    await expect(select).toHaveValue(suggested)
    const values = await select.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
    expect(values.some((v) => /^(claude-cli|opencode):/.test(v))).toBe(false)
    await shot(page, info, 'card-before')
    await card.getByRole('button', { name: 'Use and run now' }).click()
    await expect.poll(async () => (await outcome(env, bot.id))?.outcome, { timeout: 20_000 }).not.toBe('error')
    expect((await call(env, 'GET', '/api/settings')).reviewerModel).toBe(suggested)
    await expect(card.getByRole('button', { name: 'Started' })).toBeVisible()
    expect(((await call(env, 'GET', '/api/agents')) as { id: string; model?: string }[]).find((a) => a.id === bot.id)?.model).toBe('claude-cli:claude-opus-5-5') // the Bot's own model is untouched
    await shot(page, info, 'card-after')
  })

  test('Settings › Models: a stored plan Background model shows the same fix, and the Background select lists no plan model', async ({ page, env }, info) => {
    await call(env, 'PUT', '/api/settings', { reviewerModel: 'claude-cli:claude-sonnet-5-5' })
    await page.reload(); await page.locator('.rail').waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    const fix = page.locator('[data-testid="background-fix"]').first()
    await expect(fix).toBeVisible()
    await expect(fix.getByRole('combobox', { name: 'Background model' })).toBeVisible()
    const values = await page.getByRole('combobox', { name: 'Background model' }).first().locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
    expect(values.filter((v) => /^(claude-cli|opencode):/.test(v))).toEqual(['claude-cli:claude-sonnet-5-5']) // only the stored "(not connected)" row, never an offer
    await shot(page, info, 'settings')
    await fix.getByRole('button', { name: 'Use this model' }).click()
    await expect.poll(async () => (await call(env, 'GET', '/api/settings')).reviewerModel).not.toMatch(/^claude-cli:/)
    await expect(page.locator('[data-testid="background-fix"]')).toHaveCount(0)
  })
})

test.describe('with no API key', () => {
  // The worker's server has keys (worker options cannot change inside a describe), so the model list is stubbed empty; the server side of "no key" is unit-tested.
  test('the card says no model is connected and links to Settings › Models instead of an empty select', async ({ page, env }, info) => {
    await stubApi(page, /\/api\/providers\/background-model$/, () => ({ json: { options: [], stored: 'anthropic:claude-haiku-5-5', blocked: false } }))
    await failedRoutine(env, page, 'Plan Bot B')
    const card = page.locator('[data-testid="background-fix"]').first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByText(/No API-key model is connected/)).toBeVisible()
    await expect(card.getByRole('combobox')).toHaveCount(0)
    await shot(page, info, 'no-key')
    await card.getByRole('button', { name: /Add an API key in Settings/ }).click()
    await expect(page.getByRole('heading', { name: 'Models' }).first()).toBeVisible()
  })
})
