import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test } from '../fixtures'

// The Your Bot row of setup has no starter cards; the owner can still type a first message. Finishing setup makes the main Bot greet once.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })

deleteBotsItCreates()
test.afterEach(async ({ env }) => { await call(env, 'POST', '/api/onboarding/complete') }) // leave the shared worker as seeded

test('the Your Bot row shows no starter cards, keeps the first message box, and starting finishes setup', async ({ page, env, boot }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await call(env, 'POST', '/api/onboarding/progress', { step: 'bot' })
  await boot()
  await expect(dlg(page)).toBeVisible()
  await expect(dlg(page).getByLabel('Bot name')).toBeVisible()
  await expect(dlg(page).getByTestId('starter-cards')).toHaveCount(0)
  await expect(dlg(page).getByText('What can I do for you?')).toHaveCount(0)
  await expect(dlg(page).getByText('Pick a starter or type your own')).toHaveCount(0)
  await expect(dlg(page).getByPlaceholder(/^Message /)).toHaveValue('')
  await dlg(page).getByRole('button', { name: /^Start( without an agent)?$/ }).and(page.locator(':enabled')).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).done).toBe(true)
})
