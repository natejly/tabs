import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { openStagePanel } from '../stage'

// Friction r5 #3 (delete and undo), #6 (Settings order), #7 (phone pairing), plus the add-provider form P3s.
// Screenshots: set UNDO_R5_SHOTS=<dir>. Nothing here reaches a real network: Tailscale is an IPC stub, and the custom provider points at a closed loopback port.
const OUT = process.env.UNDO_R5_SHOTS
type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown, retry = 2): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch((e) => { if (retry) return null; throw e }) // ECONNRESET on a reused socket
  if (!r) return api(env, method, path, body, retry - 1)
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : (r.json() as Promise<any>)
}
const bot = async (env: Env, name: string) => ((await api(env, 'GET', '/api/agents')) as any[]).find((a) => a.name === name).id as string
const shot = async (page: any, name: string, theme: string) => { if (OUT) await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }

test('routine delete is immediate, shows Undo, and Undo brings it back', async ({ page, env, theme }) => {
  const id = await bot(env, 'Bot 02')
  await api(env, 'POST', '/api/routines', { agentId: id, name: 'Undo me r5', prompt: 'log it', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  const names = async () => ((await api(env, 'GET', '/api/routines')) as any[]).filter((r) => r.name === 'Undo me r5').length
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 02"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 02' })).toBeVisible()
  const pane = await openStagePanel(page, 'Details') // ⌘I only shows the Stage (a New tab on a fresh Bot); Details is ⌘⇧I
  await pane.getByRole('button', { name: 'More for Undo me r5', exact: true }).first().click() // Details embeds Bot settings (#1230): the routine row can show twice
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0) // no confirm: the Undo is the safety net
  await expect.poll(names).toBe(0)
  await shot(page, 'routine-undo-toast', theme)
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect.poll(names).toBe(1)
  for (const r of (await api(env, 'GET', '/api/routines')) as any[]) if (r.name === 'Undo me r5') await api(env, 'DELETE', `/api/routines/${r.id}`)
})

test('Bot delete confirm names what is lost', async ({ page, env, theme }) => {
  const made = await api(env, 'POST', '/api/agents', { name: 'Del me r5' })
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    const row = page.locator(`.rail-bot[data-id="${made.id}"]`)
    await row.scrollIntoViewIfNeeded().catch(() => {})
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    const dlg = page.getByRole('alertdialog', { name: 'Delete Del me r5?' })
    for (const w of ['chats', 'routines', 'files', 'memories']) await expect(dlg).toContainText(w)
    await shot(page, 'bot-delete-confirm', theme)
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    expect(((await api(env, 'GET', '/api/agents')) as any[]).some((a) => a.id === made.id)).toBe(true)
  } finally { await api(env, 'DELETE', `/api/agents/${made.id}`).catch(() => {}) }
})

test('custom provider: Remove always asks first; the form says why it is disabled', async ({ page, env, theme }) => {
  const made = await api(env, 'POST', '/api/providers/custom', { name: 'Closed Port r5', baseUrl: 'http://127.0.0.1:9/v1' })
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    const card = page.getByRole('group', { name: 'Closed Port r5' })
    await card.scrollIntoViewIfNeeded()
    await expect(card.getByText(/didn't list its models/)).toBeVisible()
    await card.getByRole('button', { name: 'Remove' }).click()
    const dlg = page.getByRole('alertdialog', { name: 'Remove Closed Port r5?' })
    await expect(dlg).toContainText('saved key')
    await shot(page, 'provider-remove-confirm', theme)
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    await expect(card).toBeVisible()

    await page.getByRole('button', { name: 'Add another provider' }).click()
    const why = page.getByTestId('provider-why')
    await expect(why).toHaveText('Enter a name and an address to continue.')
    await page.getByLabel('Name', { exact: true }).fill('X')
    await page.getByLabel('Address', { exact: true }).fill('not a url')
    await expect(why).toContainText('Fix the address')
    await shot(page, 'provider-form-why', theme)
    await page.getByLabel('Address', { exact: true }).fill('http://127.0.0.1:9/v1')
    await expect(why).toHaveCount(0)
  } finally { await api(env, 'DELETE', `/api/providers/custom/${made.id}?confirm=1`).catch(() => {}) }
})

test('Models: API keys come before the engine cards; Connections: the apps grid comes before phone alerts', async ({ page, theme }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await openCodingAgents(page)
  const keys = page.getByRole('group', { name: 'API keys' })
  await expect(keys).toBeVisible()
  await expect(page.locator('[data-setting="models.engine-accounts"]')).toBeVisible()
  const top = (sel: string) => page.evaluate((q) => document.querySelector(q)!.getBoundingClientRect().top, sel)
  expect(await top('[aria-label="API keys"]')).toBeLessThan(await top('[data-setting="models.engine-accounts"]'))
  await keys.scrollIntoViewIfNeeded()
  await shot(page, 'models-order', theme)

  await openSettingsPage(page, 'Connections')
  const alerts = page.getByRole('region', { name: 'Phone alerts' })
  await expect(alerts).toBeVisible()
  const grid = page.locator('.settings-page').getByRole('heading', { name: /Skills|Apps|Connections/ }).first()
  if (await grid.count()) expect((await grid.boundingBox())!.y).toBeLessThan((await alerts.boundingBox())!.y) // the apps grid leads; phone alerts come last
  await shot(page, 'connections-order', theme)
})

test('phone pairing: Turn on access reports progress and a plain error; no devices has a CTA; Remove names what it removes', async ({ page, env, theme }) => {
  // Never the owner's tailnet: what Tailscale says and the server's listener are both stubbed.
  await env.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('desktop:tailscaleStatus'); ipcMain.handle('desktop:tailscaleStatus', () => ({ installed: true, connected: true, funnel: false }))
    ipcMain.removeHandler('desktop:tailscaleIp'); ipcMain.handle('desktop:tailscaleIp', () => ({ installed: true, ip: '100.64.0.9' }))
  })
  let bind: object = { hosts: ['127.0.0.1'] }, opened: object = bind // the listener "opens" but no address appears: the plain error path
  await page.route(/\/api\/bind$/, async (r) => {
    if (r.request().method() === 'PUT') { expect(r.request().postDataJSON()).toEqual({ host: '100.64.0.9', told: true }); await new Promise((ok) => setTimeout(ok, 400)); bind = opened }
    await r.fulfill({ json: bind })
  })
  await api(env, 'PUT', '/api/apps/notify', {}) // makes a local topic; nothing is sent
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    await openSettingsPage(page, 'Serving')
    await expect(page.getByText('No devices yet')).toBeVisible()
    await page.getByRole('button', { name: 'Add a phone' }).click()
    await expect(page.getByText(/Nothing is opened to the public internet/)).toBeVisible()
    await expect(page.getByText(/Your own computers can then pair with this one by themselves, and run Bots and commands on it\./)).toBeVisible() // the button marks the owner as told
    await page.keyboard.press('Escape')
    await openSettingsPage(page, 'Notifications') // phone alerts
    await expect(page.getByText(/real notification through/)).toBeVisible()
    const remove = page.getByRole('button', { name: 'Remove address' })
    await remove.scrollIntoViewIfNeeded()
    await shot(page, 'phone-alerts', theme)
    await remove.click()
    const dlg = page.getByRole('alertdialog', { name: 'Remove your phone address?' })
    await expect(dlg).toBeVisible()
    await dlg.getByRole('button', { name: 'Cancel' }).click()

    await openSettingsPage(page, 'Serving')
    await page.getByRole('button', { name: 'Add a phone' }).click()
    const on = page.getByRole('button', { name: 'Turn on access' })
    await on.scrollIntoViewIfNeeded()
    await on.click()
    await expect(page.getByRole('button', { name: 'Turning on…' })).toBeVisible() // progress
    await expect(page.getByText(/Access did not turn on/)).toBeVisible() // plain error
    await shot(page, 'pair-error', theme)

    opened = { hosts: ['127.0.0.1', '100.64.0.9'], tailnetIp: '100.64.0.9' }
    await page.getByRole('button', { name: 'Turn on access' }).click()
    await expect(page.getByText('Access is on.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show pairing code' })).toBeVisible()
    await shot(page, 'pair-success', theme)
  } finally { await page.unroute(/\/api\/bind$/); await api(env, 'DELETE', '/api/apps/notify').catch(() => {}) }
})
