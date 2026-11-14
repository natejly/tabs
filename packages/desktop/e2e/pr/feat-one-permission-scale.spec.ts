import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

type Env = { url: string; token: string }
const bot = async (env: Env) => {
  const r = await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })
  const a = ((await r.json()) as any[]).find((x) => x.name === 'Bot 01')
  return [a.autonomy ?? null, !!a.skipPermissions, !!a.autoMode, !!a.planMode]
}

test('composer chip is one 3-step scale; Shift+Tab cycles it, Act on its own confirms, Plan is its own toggle', async ({ page, env }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  const step = page.locator('.composer-meta').getByLabel('Permissions')
  const dlg = page.getByRole('dialog', { name: 'Act on its own?' })
  await expect(step.locator('option')).toHaveText(['Ask first', 'Review, then act', 'Act on its own'])
  await box.click()
  await expect(step).toHaveValue('act') // no override: the chip shows the global level
  await box.press('Shift+Tab') // wraps to Ask first, no dialog
  await expect(step).toHaveValue('ask')
  expect(await bot(env)).toEqual(['careful', false, false, false])
  await box.press('Shift+Tab')
  await expect(step).toHaveValue('review')
  expect(await bot(env)).toEqual(['balanced', false, true, false])
  await box.press('Shift+Tab')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(step).toHaveValue('review')
  await box.press('Shift+Tab')
  await dlg.getByRole('button', { name: 'Turn on' }).click()
  await expect(step).toHaveValue('act')
  expect(await bot(env)).toEqual(['high', true, false, false])
  await step.selectOption('review')
  expect(await bot(env)).toEqual(['balanced', false, true, false])
  const plan = page.locator('.composer-meta').getByRole('button', { name: 'Plan' })
  await plan.click()
  await expect(plan).toHaveAttribute('aria-pressed', 'true')
  await expect(step).toHaveValue('review') // Plan does not touch the step
  expect(await bot(env)).toEqual(['balanced', false, true, true])
  await plan.click()
  await expect(plan).toHaveAttribute('aria-pressed', 'false')
})

test('Settings > Approvals & privacy: one 3-option level; per-area modes only in Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings-page').first()).toBeVisible()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(level.getByRole('radio')).toHaveText(['Ask first', 'Review, then act', 'Act on its own'])
  await level.getByRole('radio', { name: 'Ask first' }).click()
  await expect(level.getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('How each kind of action is handled')).toHaveCount(0)
})
