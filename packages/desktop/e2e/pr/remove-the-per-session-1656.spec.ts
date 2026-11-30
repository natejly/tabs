import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The per-session coding budget is optional: blank by default ("No limit"), a typed amount saves, clearing it saves no cap. Real server, no repos.
test('coding settings: per-session budget is blank (no limit) by default, a set value saves, clearing it removes the cap', async ({ page }) => {
  test.setTimeout(120_000)
  await openSettingsPage(page, 'General')
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await openSettingsPage(page, 'Engines & Macs')
  const plugins = page.getByRole('region', { name: 'Built-in features', exact: true })
  await plugins.getByRole('button', { name: /Claude Code/ }).first().click()
  const budget = page.getByLabel('Budget per session (USD)')
  await expect(budget).toBeVisible()
  await expect(budget).toHaveValue('')
  await expect(budget).toHaveAttribute('placeholder', 'No limit')
  await expect(page.getByText('Blank means no limit.')).toBeVisible()

  const save = page.getByRole('button', { name: 'Save', exact: true }).last()
  const put = () => page.waitForResponse((r) => r.url().includes('/api/claude-code/config') && r.request().method() === 'PUT')
  await budget.fill('5')
  let res = put(); await save.click()
  expect((await (await res).json()).maxBudgetUsd).toBe(5)
  await expect(budget).toHaveValue('5')

  await budget.fill('')
  res = put(); await save.click()
  const r = await res
  expect(r.request().postDataJSON().maxBudgetUsd).toBeUndefined()
  expect('maxBudgetUsd' in (await r.json())).toBe(false)
  await expect(budget).toHaveValue('')
})
