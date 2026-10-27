import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}

// The fixture seeds a completed onboarding; reset it so the wizard shows like a fresh install.
test('wizard: opens fresh, Skip walks to the tour, X resumes at the saved step, Done completes', async ({ page, env, boot }) => {
  await call(env, 'POST', '/api/onboarding/reset')
  await boot()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText('Welcome to Boathouse')).toBeVisible()
  expect((await call(env, 'GET', '/api/onboarding')).wizardStep).toBe('welcome')

  // Skip until the tour (the visible steps depend on what is already set up).
  const tour = dlg.getByText('A quick look around')
  for (let i = 0; i < 8 && !(await tour.isVisible()); i++) await dlg.getByRole('button', { name: 'Skip step', exact: true }).click()
  await expect(tour).toBeVisible()
  await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).wizardStep).toBe('tour')

  // Close with X: the wizard pauses (not done) and a reload resumes at the tour.
  await dlg.getByRole('button', { name: /^Close/ }).click()
  await expect(dlg).toHaveCount(0)
  expect((await call(env, 'GET', '/api/onboarding')).done).toBe(false)
  await page.reload()
  await page.locator('.rail').waitFor()
  await expect(page.getByRole('dialog').getByText('A quick look around')).toBeVisible()

  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(async () => (await call(env, 'GET', '/api/onboarding')).done).toBe(true)
})

test('Settings > General "Set up again" reopens the wizard at Welcome', async ({ page, env }) => {
  await call(env, 'POST', '/api/onboarding/complete')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Set up again' }).click()
  await expect(page.getByRole('dialog').getByText('Welcome to Boathouse')).toBeVisible()
  expect((await call(env, 'GET', '/api/onboarding')).done).toBe(false)
  await page.getByRole('dialog').getByRole('button', { name: /^Close/ }).click()
  await call(env, 'POST', '/api/onboarding/complete') // leave the shared worker app as seeded
})
