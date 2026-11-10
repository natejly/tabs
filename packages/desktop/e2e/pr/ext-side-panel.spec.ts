import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The extension's local pairing mints a revocable "Chrome side panel" device, shown in Settings > Connections.
test('pairing the Chrome extension adds a revocable Chrome side panel device whose token reaches chat routes', async ({ page, boot, env }) => {
  const origin = 'chrome-extension://ddhfbohjlpendkdhjjbhkbddcnmmfgik'
  const pair = async () => {
    const r = await fetch(`${env.url}/api/chromectl/pair?panel=1`, { method: 'POST', headers: { origin } })
    expect(r.status).toBe(200)
    return ((await r.json()) as { deviceToken: string }).deviceToken
  }
  const first = await pair()
  const second = await pair() // re-pair swaps the token, not the row
  const agents = (t: string) => fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${t}` } }).then((r) => r.status)
  expect(await agents(first)).toBe(401)
  expect(await agents(second)).toBe(200)

  await boot()
  await openSettingsPage(page, 'devices') // Devices moved under Connections
  await expect(page.locator('.settings-page').getByText('Chrome side panel')).toHaveCount(1)
})
