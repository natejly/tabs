import { expect, stubApi, test } from '../fixtures'

// The model picker shows usage bars under a plan route (Claude plan, ChatGPT plan), fed by each plugin's status route.
type Env = { url: string; token: string }
const call = async (env: Env, path: string): Promise<any> => (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json().catch(() => [])
const soon = Date.now() + 3 * 3600_000

test('model picker shows a bar per plan window, with percent, tone and reset', async ({ page, env }, info) => {
  await stubApi(page, /^\/api\/providers$/, async ({ method }) => {
    if (method !== 'GET') return undefined
    const list = (await call(env, '/api/providers')) as { id: string }[]
    const m = (id: string) => ({ id, label: id.split(':')[1], pays: 'plan' })
    return { json: [...list.filter((p) => p.id !== 'claude-cli' && p.id !== 'chatgpt'), { id: 'claude-cli', name: 'Claude plan', connected: true, source: null, models: [m('claude-cli:claude-sonnet-5-5')] }, { id: 'chatgpt', name: 'ChatGPT plan', connected: true, source: null, models: [m('chatgpt:gpt-5.5')] }] }
  })
  await stubApi(page, /^\/api\/claude-plan\/status$/, async () => ({ json: { state: 'signed_in', plan: 'max', enabled: true, prewarm: false, windows: [{ kind: 'five_hour', status: 'allowed', percent: 37, resetsAt: soon }, { kind: 'seven_day', status: 'allowed_warning', percent: 93 }] } }))
  await stubApi(page, /^\/api\/codex\/status$/, async () => ({ json: { state: 'ready', auth: 'chatgpt', plan: 'plus', enabled: true, models: [], windows: [{ kind: 'primary', label: '5-hour', percent: 14, resetsAt: soon }, { kind: 'secondary', label: 'Weekly', percent: 75 }] } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-bot, .rail-row[data-id]').first().click()
  await page.getByRole('button', { name: /^Model:/ }).first().click()
  const pop = page.getByRole('dialog', { name: 'Choose a model' })

  await pop.getByRole('button', { name: 'Claude plan' }).click()
  const claude = pop.getByRole('group', { name: 'Claude plan usage' })
  await expect(claude.getByRole('progressbar')).toHaveCount(2)
  await expect(claude).toContainText('5-hour')
  await expect(claude).toContainText('37%')
  await expect(claude).toContainText('93%')
  await expect(claude.locator('[data-tone="ok"]')).toHaveCount(1)
  await expect(claude.locator('[data-tone="bad"]')).toHaveCount(1)
  await expect(claude.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '37')
  await expect(claude.locator('.plan-bar').first()).toHaveAttribute('title', /5-hour: 37% used, resets /)
  const shots = process.env.PLAN_BARS_SHOTS
  if (shots) await pop.screenshot({ path: `${shots}/claude-${info.project.name}.png` })

  await pop.getByRole('button', { name: 'ChatGPT plan' }).click()
  const gpt = pop.getByRole('group', { name: 'ChatGPT plan usage' })
  await expect(gpt.getByRole('progressbar')).toHaveCount(2)
  await expect(gpt).toContainText('Weekly')
  await expect(gpt).toContainText('75%')
  await expect(gpt.locator('[data-tone="warn"]')).toHaveCount(1)
  if (shots) await pop.screenshot({ path: `${shots}/chatgpt-${info.project.name}.png` })
})
