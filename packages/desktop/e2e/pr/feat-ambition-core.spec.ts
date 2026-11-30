import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const DATA = { altitude: 'Crash-free app', depth: 'Read the crash logs first', range: 'SRE postmortems', verify: 'Run the tests', verdict: 'unverified', judge: 'owner', evidence: 'looks right' }

test('Bot editor Ambition select defaults to High and persists', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  await page.locator('.rail-rows .rail-row', { has: page.locator('b', { hasText: /^Bot 13$/ }) }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const dlg = page.getByTestId('bot-settings') // Bot settings are the lower half of the Details tab (#1230)
  await dlg.getByText('More', { exact: true }).click() // Ambition sits under More in the editor
  const sel = dlg.getByRole('combobox', { name: 'Ambition' })
  await expect(sel).toHaveValue('high')
  await expect(sel.locator('option')).toHaveText(['Off', 'Normal', 'High'])
  const patch = page.waitForRequest((r) => r.method() === 'PATCH' && /\/api\/agents\//.test(r.url()))
  await sel.selectOption('normal')
  await dlg.getByRole('button', { name: /^Save/ }).click()
  expect((await patch).postDataJSON()).toMatchObject({ ambition: 'normal' })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(async () => { // Save keeps the page now, so poll for the write
    const list = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { name: string; ambition?: string }[]
    return list.find((a) => a.name === 'Bot 13')!.ambition
  }).toBe('normal')
})

test('ambition.plan card is hidden in normal mode', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const entry = { seq: 1, updatedSeq: 1, entryId: 'amb1', agentId: env.throwaway, sessionId: agents.find((a) => a.id === env.throwaway)!.currentSessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'ambition', type: 'ambition.plan', data: DATA, fallback: 'Plan: x', state: 'done' } }
  await page.addInitScript(({ id, entry }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries: [entry] }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: env.throwaway, entry })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.locator('.wg-card[aria-label="Plan"]')).toHaveCount(0) // Dev mode only
})
