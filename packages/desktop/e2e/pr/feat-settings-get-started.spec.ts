import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > General > Get started: a checklist whose rows reopen the setup steps. The Chrome step reads only the fixture root (BOATHOUSE_CHROME_ROOT, set by fixtures.ts), and nothing is imported: Import is never pressed.
// SHOTS_DIR=<dir> saves one screenshot of the Settings entry.
const dir = process.env.SHOTS_DIR
const api = (env: { url: string; token: string }, path: string) => fetch(env.url + path, { method: 'POST', headers: { authorization: `Bearer ${env.token}` } })

test.use({ keys: false }) // no provider key, so the model row is still to do

test.afterEach(async ({ env }) => { await api(env, '/api/onboarding/complete') })

test('Get started shows each row, opens the Chrome step, and Run setup again opens the welcome step', async ({ page, env, theme }) => {
  await api(env, '/api/onboarding/complete')
  await openSettingsPage(page, 'General')
  const sec = page.getByRole('region', { name: 'Get started' })
  await expect(sec).toBeVisible()
  // No key and no import, so those two rows are to do; the fixture data root already holds extra Bots, so the Bot row is done.
  for (const name of ['Connect a model', 'Import from Chrome']) await expect(sec.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(sec.getByRole('button', { name: 'Set up your Bot, done' })).toBeVisible()
  await expect(sec.getByRole('button', { name: /^Connect your apps/ })).toBeVisible() // done or not depends on what the fixture machine has ready
  await expect(sec.getByRole('img', { name: 'Done' })).toHaveCount(await sec.getByRole('button', { name: /, done$/ }).count()) // one check per done row, none on the two to do
  if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `settings-get-started-${theme}.png`) }) }

  await sec.getByRole('button', { name: 'Import from Chrome' }).click()
  const dlg = page.getByRole('dialog', { name: 'Setup' })
  const sheet = dlg.getByRole('region', { name: 'Bring your browser' })
  await expect(sheet.getByLabel('Chrome profile').locator('option')).toHaveText(['Fixture Person (fixture@example.test)'])
  await expect(dlg.getByText('Step 3 of 5')).toBeVisible()
  await sheet.getByRole('button', { name: 'Skip for now' }).click()
  await dlg.getByRole('button', { name: 'Do this later' }).click() // Connect your apps
  await expect(dlg.getByLabel('Bot name')).toBeVisible()
  await dlg.getByRole('button', { name: 'Skip setup', exact: true }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.locator('.settings-page')).toHaveCount(0) // finishing setup lands in the chat: wait for it to leave Settings, or the reopen below clicks a nav that is about to unmount

  await openSettingsPage(page, 'General')
  await sec.getByRole('button', { name: 'Run setup again' }).click()
  await expect(dlg.getByText('Welcome to Tabs')).toBeVisible()
  await expect(dlg.getByText('Step 1 of 5')).toBeVisible()
  await dlg.getByRole('button', { name: 'Skip setup', exact: true }).click()
  await expect(dlg).toHaveCount(0)
})
