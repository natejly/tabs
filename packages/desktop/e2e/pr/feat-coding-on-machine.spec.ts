import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding start box names the computer a session runs on (picker top right, no hardcoded "This Mac"), disables offline computers with the reason,
// filters projects by computer, and sends the chosen machineId. /machines and /machine are stubbed (a real second computer is not available here); engines are stubbed like the sibling specs.
test.use({ keys: false })
// projects come from a config stub so the spec does not depend on the server's repo checks
const MACHINES = {
  defaultId: 'srv',
  machines: [
    { id: 'srv', label: 'sliger-ubuntu', platform: 'linux', online: true, server: true, canRun: true },
    { id: 'mac', label: 'Nate MacBook Pro', platform: 'darwin', online: true, server: false, canRun: true },
    { id: 'off', label: 'Old Laptop', platform: 'darwin', online: false, server: false, canRun: false, reason: 'Offline' },
  ],
}
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const stubEngines = (page: Page) => page.addInitScript((list) => {
  const orig = window.fetch.bind(window)
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    return orig(input, init)
  }
}, ENGINES)

test('coding start box: environment picker names the computer, disables offline ones and remembers the choice', async ({ page, env }) => {
  test.setTimeout(120_000)
  const put: unknown[] = []
  await page.evaluate(() => { localStorage.removeItem('boathouse.newtab.coding') })
  await stubEngines(page)
  await stubApi(page, /^\/api\/claude-code\/config$/, () => ({ json: { repos: [{ id: 'alpha', label: 'alpha-app', path: '/srv/alpha-app', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli' } }))
  await stubApi(page, /^\/api\/claude-code\/machines$/, () => ({ json: MACHINES }))
  await stubApi(page, /^\/api\/claude-code\/machine$/, ({ body }) => { put.push(body); return { json: { ok: true } } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()

  // default = the server's computer, named, never "This Mac"
  await expect(ncs.getByRole('button', { name: /^Workspace:/ })).toContainText('sliger-ubuntu')
  await expect(ncs).not.toContainText('This Mac')
  const picker = ncs.getByTestId('env-picker').getByRole('combobox', { name: 'Run on' })
  await expect(picker).toContainText('sliger-ubuntu')
  await picker.click()
  await expect(page.getByRole('option', { name: /Old Laptop · Mac · offline \(Offline\)/ })).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('option', { name: /Nate MacBook Pro · Mac · online/ }).click()

  await expect(ncs.getByRole('button', { name: /^Workspace:/ })).toContainText('Nate MacBook Pro')
  await expect.poll(() => put).toEqual([{ machineId: 'mac' }])
  await expect(ncs.getByRole('button', { name: 'Project: No Repo' })).toBeVisible() // alpha-app lives on the server's computer (no machineId)
})
