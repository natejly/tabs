import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The Claude plan can be the Background (small) model: it is offered in the picker under its plan label, saves, and shows no "only runs chats you watch" fix.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}

test('Settings › Models: Claude plan models are in the Background model picker and can be saved', async ({ page, env }) => {
  await call(env, 'PUT', '/api/settings', { reviewerModel: 'anthropic:claude-haiku-5-5' })
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    const select = page.getByRole('combobox', { name: 'Background model' }).first()
    await expect.poll(() => select.locator('option').count()).toBeGreaterThan(1)
    const plan = await select.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter((v) => v.startsWith('claude-cli:')))
    expect(plan.length).toBeGreaterThan(0)
    const groups = await select.locator('optgroup').evaluateAll((els) => els.map((e) => e.getAttribute('label') ?? ''))
    expect(groups.some((g) => /Claude plan/.test(g))).toBe(true) // same label as the main model picker
    await select.selectOption(plan[0]!)
    await expect.poll(async () => (await call(env, 'GET', '/api/settings')).reviewerModel).toBe(plan[0])
    await expect(page.locator('[data-testid="background-fix"]')).toHaveCount(0)
  } finally { await call(env, 'PUT', '/api/settings', { reviewerModel: 'anthropic:claude-haiku-5-5' }) }
})
