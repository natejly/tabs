import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > General > Get started: a list whose rows reopen the setup page there. The Browser row reads only the fixture root (BOATHOUSE_CHROME_ROOT, set by fixtures.ts), and nothing is imported: Import is never pressed.
// SHOTS_DIR=<dir> saves one screenshot of the Settings entry.
const dir = process.env.SHOTS_DIR
const api = (env: { url: string; token: string }, path: string) => fetch(env.url + path, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })

test.use({ keys: false }) // no provider key, so the model row is still to do

test.afterEach(async ({ env }) => { await api(env, '/api/onboarding/complete') })

test('Get started lists the page’s parts, a row opens the page there, and Run setup again opens it from the top', async ({ page, env, theme }) => {
  await api(env, '/api/onboarding/complete')
  await openSettingsPage(page, 'General')
  const sec = page.getByRole('region', { name: 'Get started' })
  await expect(sec).toBeVisible()
  for (const name of ['Agents', 'Look', 'Apps', 'Phone', 'Your Bot']) await expect(sec.getByRole('button', { name: new RegExp(`^${name}(, done)?$`) })).toBeVisible()
  await expect(sec.getByRole('img', { name: 'Done' })).toHaveCount(await sec.getByRole('button', { name: /, done$/ }).count()) // one check per done row
  if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `settings-get-started-${theme}.png`) }) }

  await sec.getByRole('button', { name: /^Apps/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  await expect(dlg.locator('li[data-section="apps"] .setup-body')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  await openSettingsPage(page, 'General')
  await sec.getByRole('button', { name: 'Run setup again' }).click()
  await expect(dlg.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(dlg.locator('.setup-body')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
})
