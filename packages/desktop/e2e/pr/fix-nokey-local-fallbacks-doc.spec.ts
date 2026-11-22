import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Simulates "no keys, no ChatGPT plan" at the API edge, then checks the hints and the Add API key button.
test('Settings > General says quick checks run locally without a key, and Add API key opens Models @quarantine', async ({ page, env }) => {
  await stubApi(page, /^\/api\/(providers|chatgpt|voice)$/, async ({ method, path }) => {
    if (method !== 'GET' && path !== '/api/chatgpt') return undefined
    if (path === '/api/providers') return { json: [] }
    if (path === '/api/chatgpt') return { json: { status: 'signed_out', sharing: false, usage: null, usageNote: '', manageUrl: '', planFallback: false } }
    const j = await (await fetch(env.url + path, { headers: { authorization: `Bearer ${env.token}` } })).json() as any
    return { json: { ...j, transcriber: { ...j.transcriber, openaiReady: false } } }
  })
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice') // the hint moved from General with 99ad83d8
  const hint = page.getByRole('status').filter({ hasText: 'quick checks' }).first()
  await expect(hint).toBeVisible()
  await hint.getByRole('button', { name: 'Add API key' }).click()
  await expect(page.getByRole('heading', { name: 'Providers' })).toBeVisible()
})
