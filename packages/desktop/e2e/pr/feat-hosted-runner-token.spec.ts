import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// A computer paired with a `runner` code: Settings says what it can do, and saved secrets cannot be turned on for it.
test('a runner is listed as one that only runs coding sessions, with saved secrets off for good', async ({ page, env }) => {
  const json = { 'content-type': 'application/json' }, owner = { authorization: `Bearer ${env.token}`, ...json }
  const pair = async (label: string, body: Record<string, unknown>) => {
    const { code } = (await (await fetch(`${env.url}/api/devices/pair/start`, { method: 'POST', headers: owner, body: JSON.stringify({ url: env.url, label, ...body }) })).json()) as { code: string }
    const r = await fetch(`${env.url}/pair/complete`, { method: 'POST', headers: json, body: JSON.stringify({ code, label, platform: 'linux', machineId: `e2e-${label.replace(/ /g, '-')}` }) })
    expect(r.status).toBe(200)
    return (await r.json()) as { deviceId: string; deviceToken: string }
  }
  const runner = await pair('Coding account', { scope: 'runner' }), plain = await pair('Plain computer', {})
  try {
    expect((await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${runner.deviceToken}` } })).status).toBe(403)
    expect((await fetch(`${env.url}/api/devices/me`, { headers: { authorization: `Bearer ${runner.deviceToken}` } })).status).toBe(200)
    await openSettingsPage(page, 'Serving')
    const row = (name: string) => page.getByRole('region', { name: 'Paired devices', exact: true }).getByRole('listitem').filter({ hasText: name })
    await expect(row('Coding account').getByText('Reaches: Nothing, it only runs coding sessions', { exact: true })).toBeVisible()
    const secrets = (name: string) => row(name).getByRole('switch', { name: 'Can use saved secrets', exact: true })
    await expect(secrets('Coding account')).toBeDisabled()
    await expect(secrets('Coding account')).not.toBeChecked()
    await expect(secrets('Plain computer')).toBeEnabled()
  } finally {
    for (const d of [runner, plain]) await fetch(`${env.url}/api/devices/${d.deviceId}`, { method: 'DELETE', headers: owner })
  }
})
