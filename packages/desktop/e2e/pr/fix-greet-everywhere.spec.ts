import type { Page } from '@playwright/test'
import { deleteBotsItCreates, expect, test } from '../fixtures'

// Step 4 of first run has no starter cards; the owner can still type a first message. Finishing setup makes the main Bot greet once.
type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Setup' })

deleteBotsItCreates()
test.afterEach(async ({ env }) => { await call(env, 'POST', '/api/onboarding/complete') }) // leave the shared worker as seeded

test('first-run step 4 shows no starter cards, keeps the composer, and Skip finishes setup', async ({ page, env, boot }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await call(env, 'POST', '/api/onboarding/progress', { step: 'bot' })
  await boot()
  await expect(dlg(page)).toBeVisible()
  await expect(dlg(page).getByText('Your first Bot')).toBeVisible()
  await expect(dlg(page).getByTestId('starter-cards')).toHaveCount(0)
  await expect(dlg(page).getByText('What can I do for you?')).toHaveCount(0)
  await expect(dlg(page).getByText('Pick a starter or type your own')).toHaveCount(0)
  await expect(dlg(page).getByRole('textbox', { name: /^Message / })).toHaveValue('')
  await dlg(page).getByRole('button', { name: /Skip, start with an empty chat/ }).click()
  await expect(dlg(page)).toHaveCount(0)
  await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).done).toBe(true)
})
