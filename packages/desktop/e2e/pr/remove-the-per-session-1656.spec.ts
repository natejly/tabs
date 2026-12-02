import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The per-session coding budget is optional: blank by default ("No limit"), a typed amount saves, clearing it saves no cap. Real server, no repos.
const cfg = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/claude-code/config`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { maxBudgetUsd?: number }

test('coding settings: per-session budget is blank (no limit) by default, a set value saves, clearing it removes the cap', async ({ page, env }) => {
  test.setTimeout(120_000)
  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  expect('maxBudgetUsd' in (await cfg(env))).toBe(false) // the server's default: no cap
  await openSettingsPage(page, 'Connections')
  await page.getByRole('button', { name: /Claude Code/ }).first().click() // the repo limits show in Dev mode
  const budget = page.getByLabel('Budget per session (USD)')
  await expect(budget).toBeVisible()
  await expect(budget).toHaveValue('')
  await expect(budget).toHaveAttribute('placeholder', 'No limit')
  await expect(page.getByText('Blank means no limit.').first()).toBeVisible() // the turn cap has the same hint

  const save = page.getByRole('button', { name: 'Save', exact: true }).last()
  const put = () => page.waitForResponse((r) => r.url().includes('/api/claude-code/config') && r.request().method() === 'PUT')
  await budget.fill('5')
  let res = put(); await save.click()
  expect((await (await res).json()).maxBudgetUsd).toBe(5)
  await expect(budget).toHaveValue('5')
  expect((await cfg(env)).maxBudgetUsd).toBe(5)

  await budget.fill('')
  res = put(); await save.click()
  const r = await res
  expect(r.request().postDataJSON().maxBudgetUsd).toBeUndefined()
  expect('maxBudgetUsd' in (await r.json())).toBe(false)
  await expect(budget).toHaveValue('')
  expect('maxBudgetUsd' in (await cfg(env))).toBe(false)
})
