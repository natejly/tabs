import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { sweepSelects } from '../sweepSelects'

const api = async (env: { url: string; token: string }, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}

test.describe('select sweep (e2e/sweepSelects.ts)', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => window.desktop.setDevMode(true)) // the state menus.spec.ts sweeps in
    await page.reload()
    await page.locator('.rail').waitFor()
  })

  test('Document search asks before it switches, and Cancel leaves it as it was, also on the server', async ({ page, env }) => {
    const chosen = async () => (await api(env, 'GET', '/api/capabilities') as { id: string; global: string }[]).find((s) => s.id === 'retrieval')!.global
    const before = await chosen()
    await openSettingsPage(page, 'Advanced')
    const body = page.locator('.settings-body')
    const engine = body.getByLabel('Document search engine')
    await expect(engine).toHaveValue(before)
    const r = await sweepSelects(page, body)
    expect(r.asked).toEqual(['Document search engine'])
    await expect(engine).toHaveValue(before)
    await expect(body.getByText(/^Switch search to /)).toHaveCount(0)
    expect(await chosen()).toBe(before)
  })

  test('selects that ask only on the way back are put back', async ({ page }) => {
    // By its tab, so More stays folded: Session terminal and Default Bot for sessions in there do not save a new choice (the handler reads the select after React has put the old value back).
    await openSettingsPage(page, 'General')
    await page.locator('.set-nav').getByRole('tab', { name: 'Coding', exact: true }).click()
    const body = page.locator('.settings-body')
    const mode = body.getByLabel('When a session wants to act'), terminals = body.getByLabel('Terminal approvals')
    const before = [await mode.inputValue(), await terminals.inputValue()]
    expect((await sweepSelects(page, body)).asked).toEqual(expect.arrayContaining(['When a session wants to act', 'Terminal approvals']))
    expect([await mode.inputValue(), await terminals.inputValue()]).toEqual(before)
  })

  test('approvals by area: the group is rebuilt and folds shut under the sweep, and every area is still swept', async ({ page, env }) => {
    const before = (await api(env, 'GET', '/api/settings')).approvalModes
    await openSettingsPage(page, 'Safety') // opens its More group
    const body = page.locator('.settings-body')
    const areas = await body.locator('[data-setting^="autonomy.mode."] select').count()
    expect(areas).toBeGreaterThan(5)
    expect((await sweepSelects(page, body)).count).toBeGreaterThanOrEqual(areas)
    expect((await api(env, 'GET', '/api/settings')).approvalModes).toEqual(before)
  })
})
