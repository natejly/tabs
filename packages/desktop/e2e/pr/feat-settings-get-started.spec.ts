import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > General > Get started reopens the setup steps. The Chrome step reads only the fixture root (BOATHOUSE_CHROME_ROOT, set by fixtures.ts), and nothing is imported: Import is never pressed.
// SHOTS_DIR=<dir> saves one screenshot of the Settings entry.
const dir = process.env.SHOTS_DIR
const api = (env: { url: string; token: string }, path: string) => fetch(env.url + path, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })

test.afterEach(async ({ env }) => { await api(env, '/api/onboarding/complete') })

test('Get started on General reopens setup and walks to the Chrome step', async ({ page, env, theme }) => {
  await api(env, '/api/onboarding/complete')
  await openSettingsPage(page, 'General')
  await expect(page.getByRole('region', { name: 'Get started' })).toBeVisible()
  if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `settings-get-started-${theme}.png`) }) }
  await page.getByRole('button', { name: 'Run setup again' }).click()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  await expect(dlg.getByText('Welcome to Boathouse')).toBeVisible()
  await dlg.getByRole('button', { name: 'Continue' }).click()
  await expect(dlg.getByRole('heading', { name: 'Connect a model' })).toBeVisible()
  await dlg.getByRole('button', { name: 'Do this later' }).click()
  const sheet = dlg.getByRole('region', { name: 'Bring your browser' })
  await expect(sheet.getByLabel('Chrome profile').locator('option')).toHaveText(['Fixture Person (fixture@example.test)'])
  await sheet.getByRole('button', { name: 'Skip for now' }).click()
  await expect(dlg.getByLabel('Bot name')).toBeVisible()
  await dlg.getByRole('button', { name: 'Skip setup', exact: true }).click()
  await expect(dlg).toHaveCount(0)
})
