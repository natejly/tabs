import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Corrected copy on the Claude plan card (Settings > Models): background wakes are refused, not moved. Same stub as feat-claude-cli-backend: with /api/claude-plan/* and /api/providers stubbed at the API edge.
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
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name: 'Dev mode' })
  if ((await sw.getAttribute('aria-checked')) !== String(dev)) await sw.click()
  await openSettingsPage(page, 'Models')
}

test('Claude plan card says unattended wakes are refused, and no longer claims routines and voice stay on API-key models', async ({ page }) => {
  await stub(page, { state: 'signed_in', plan: 'max', version: '2.1.0', enabled: true, prewarm: false })
  await openModels(page, false)
  const card = page.getByRole('group', { name: 'Claude plan (CLI)' })
  await expect(card.getByText(/Routines, heartbeats, voice and messages from other Bots are refused on this plan, so give those Bots an API-key model\./)).toBeVisible()
  await expect(card.getByText(/A finished Claude Code session posts its report in the chat instead\./)).toBeVisible()
  await expect(card.getByText(/routines and voice stay on API-key models/)).toHaveCount(0)
})
