import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The Claude plan card on Settings > Models, with /api/claude-plan/* and /api/providers stubbed at the API edge.
type St = { state: string; plan?: string; version?: string; enabled: boolean; prewarm: boolean }
const key = (id: string, name: string) => ({ id, name, connected: true, source: 'settings', last4: '1234', models: [{ id: `${id}:m1`, label: `${name} model`, pays: 'key' }] })

/** Electron file:// fetches aren't intercepted by page.route, so the stub patches fetch in the page. PUT bodies land in window.__puts. */
async function stub(page: Page, st: St, statusCode = 200) {
  await page.evaluate(([cur, providers, code]) => {
    const w = window as unknown as { __real?: typeof fetch; __puts: unknown[] }
    w.__real ??= window.fetch.bind(window)
    const real = w.__real
    let now = cur
    w.__puts = []
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (/\/api\/providers$/.test(url) && (init?.method ?? 'GET') === 'GET') return json(providers)
      if (/\/api\/claude-plan\/status$/.test(url)) return json(code === 200 ? now : { error: 'Owner only' }, code)
      if (/\/api\/claude-plan\/config$/.test(url)) { const b = JSON.parse(String(init?.body)); w.__puts.push(b); now = { ...now, ...b }; return json(now) }
      return real(input, init)
    }
  }, [st, [key('anthropic', 'Anthropic'), key('openai', 'OpenAI')], statusCode] as const)
}
const puts = (page: Page) => page.evaluate(() => (window as unknown as { __puts: unknown[] }).__puts)
async function openModels(page: Page, dev: boolean) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced')
  const sw = page.getByRole('switch', { name: 'Dev mode' })
  if ((await sw.getAttribute('aria-checked')) !== String(dev)) await sw.click()
  await openSettingsPage(page, 'Models')
}

test('Claude plan card shows without Dev mode; API-key rows are still there', async ({ page }) => {
  await stub(page, { state: 'signed_in', plan: 'max', version: '2.1.0', enabled: false, prewarm: false })
  await openModels(page, false)
  const card = page.getByRole('group', { name: 'Claude plan' })
  await expect(card.getByText('Not connected', { exact: true })).toBeVisible() // signed in but not switched on
  await expect(card.getByRole('button', { name: 'Use my Claude plan' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'OpenAI', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Anthropic' })).toBeVisible()
})

test('a non-owner (status 403) sees no card and no error text', async ({ page }) => {
  await stub(page, { state: 'signed_in', enabled: false, prewarm: false }, 403)
  await openModels(page, false)
  await expect(page.getByRole('group', { name: 'OpenAI', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Claude plan' })).toHaveCount(0)
  await expect(page.getByText('Owner only')).toHaveCount(0)
})

test('signed in: Use my Claude plan sends PUT, then Connected with the plan and Turn off; Dev mode adds prewarm', async ({ page }) => {
  await stub(page, { state: 'signed_in', plan: 'max', version: '2.1.0', enabled: false, prewarm: false })
  await openModels(page, true)
  const card = page.getByRole('group', { name: 'Claude plan' })
  await expect(card.getByRole('listitem')).toHaveCount(0)
  await expect(card.getByText("Chats, routines, heartbeats, voice and other background work all run on your Claude plan and count against its usage limits.")).toBeVisible()
  await expect(card.getByRole('switch', { name: 'Keep a process ready' })).toHaveCount(0) // only once enabled
  await card.getByRole('button', { name: 'Use my Claude plan' }).click()
  await expect.poll(() => puts(page)).toEqual([{ enabled: true }])
  await expect(card.getByText('Connected', { exact: true })).toBeVisible()
  await expect(card.getByText('Max plan')).toBeVisible()
  await expect(card.getByText('Claude Code 2.1.0')).toBeVisible()
  await card.getByRole('switch', { name: 'Keep a process ready' }).click()
  await expect.poll(() => puts(page)).toEqual([{ enabled: true }, { prewarm: true }])
  await card.getByRole('button', { name: 'Turn off' }).click()
  await expect.poll(() => puts(page)).toEqual([{ enabled: true }, { prewarm: true }, { enabled: false }])
  await expect(card.getByText('Not connected', { exact: true })).toBeVisible()
  await expect(card.getByLabel(/API key/i)).toHaveCount(0)
})

test('without Dev mode there is no CLI version and no prewarm switch', async ({ page }) => {
  await stub(page, { state: 'signed_in', plan: 'max', version: '2.1.0', enabled: true, prewarm: false })
  await openModels(page, false)
  const card = page.getByRole('group', { name: 'Claude plan' })
  await expect(card.getByText('Connected', { exact: true })).toBeVisible()
  await expect(card.getByText('Max plan')).toBeVisible()
  await expect(card.getByText('2.1.0')).toHaveCount(0)
  await expect(card.getByRole('switch')).toHaveCount(0)
})

for (const dev of [true, false]) {
  test(`expired sign-in shows the sign-in step and no way to turn it on (Dev mode ${dev})`, async ({ page }) => {
    await stub(page, { state: 'expired', plan: 'pro', enabled: false, prewarm: false })
    await openModels(page, dev)
    const card = page.getByRole('group', { name: 'Claude plan' })
    await expect(card.getByText('Sign-in expired')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Sign in with Claude' })).toBeVisible() // the CLI's own login runs from the app now (the Terminal-and-Copy step is only the fallback after a failure)
    await expect(card.getByRole('button', { name: 'Use my Claude plan' })).toHaveCount(0)
    await expect(card.getByRole('link', { name: 'Install Claude Code' })).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Check again' })).toBeVisible()
  })
}

test('not installed lists the install step; sign-in follows once it is installed', async ({ page }) => {
  await stub(page, { state: 'not_installed', enabled: false, prewarm: false })
  await openModels(page, false)
  const card = page.getByRole('group', { name: 'Claude plan' })
  await expect(card.getByText('Not connected', { exact: true })).toBeVisible()
  await expect(card.getByRole('listitem')).toHaveCount(1)
  await expect(card.getByRole('link', { name: 'Install Claude Code' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Sign in with Claude' })).toHaveCount(0)
})
