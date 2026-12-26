import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding start box offers the engines of the computer picked: choosing another computer asks the server for THAT computer's list (`start-engines?machineId=`), so Codex and
// Cursor show up next to Claude Code when its CLI is there, and the server's own list comes back with the server. A real second computer is not available here: /machines and
// start-engines are stubbed, like feat-coding-on-machine.spec.ts.
test.use({ keys: false })
const MACHINES = {
  defaultId: 'srv',
  machines: [
    { id: 'srv', label: 'sliger-ubuntu', platform: 'linux', online: true, server: true, canRun: true },
    { id: 'mac', label: 'Nate MacBook Pro', platform: 'darwin', online: true, server: false, canRun: true },
  ],
}
const view = (id: string, label: string, ready: boolean, extra: Record<string, unknown> = {}) => ({ id, label, ready, decides: id !== 'claude-code' && id !== 'codex', defaultWorkspace: 'current', models: ready ? [{ id: 'default', label: 'Default', isDefault: true }] : [], ...extra })
const SERVER_LIST = [view('claude-code', 'Claude Code', true), view('codex', 'Codex', false, { hint: 'Codex is not installed. Install it with `brew install codex`.' }), view('cursor-cli', 'Cursor', false, { hint: 'Cursor is not installed.' })]
const MAC_LIST = [view('claude-code', 'Claude Code', true), view('codex', 'Codex', true), view('cursor-cli', 'Cursor', true)]
const stubEngines = (page: Page) => page.addInitScript(([server, mac]) => {
  const w = window as unknown as { __engineAsks: (string | null)[] }
  w.__engineAsks = []
  const orig = window.fetch.bind(window)
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') {
      const m = u.searchParams.get('machineId')
      w.__engineAsks.push(m)
      return new Response(JSON.stringify({ engines: m === 'mac' ? mac : server, at: Date.now(), stale: false }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return orig(input, init)
  }
}, [SERVER_LIST, MAC_LIST])

test('coding start box: another computer offers Claude Code, Codex and Cursor from its own list, the server keeps its own', async ({ page }) => {
  test.setTimeout(120_000)
  await page.evaluate(() => { localStorage.removeItem('boathouse.newtab.coding') })
  await stubEngines(page)
  await stubApi(page, /^\/api\/claude-code\/config$/, () => ({ json: { repos: [{ id: 'alpha', label: 'alpha-app', path: '/srv/alpha-app', base: 'origin/main' }, { id: 'beta', label: 'mac-app', path: '/Users/nate/mac-app', base: 'origin/main', machineId: 'mac' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli' } }))
  await stubApi(page, /^\/api\/claude-code\/machines$/, () => ({ json: MACHINES }))
  await stubApi(page, /^\/api\/claude-code\/machine$/, () => ({ json: { ok: true } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  const rail = page.getByRole('group', { name: 'Coding engine' })
  const trigger = ncs.getByRole('button', { name: /^Engine and model:/ })

  // the server: only what it can run (Codex and Cursor are not set up here), asked without a computer
  await trigger.click()
  await expect(rail.getByRole('button', { name: 'Claude Code' })).toBeVisible()
  await expect(rail.getByRole('button', { name: /^Codex, set up in Settings$/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // another computer: its own list is asked for with its id, and all three are choices
  await ncs.getByTestId('env-picker').getByRole('combobox', { name: 'Run on' }).click()
  await page.getByRole('option', { name: /Nate MacBook Pro · Mac · online/ }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __engineAsks: (string | null)[] }).__engineAsks)).toContain('mac')
  await expect(ncs.getByTestId('env-picker').getByRole('combobox', { name: 'Run on' })).toContainText('Nate MacBook Pro')
  await trigger.click()
  for (const name of ['Claude Code', 'Codex', 'Cursor']) await expect(rail.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(rail.getByRole('button', { name: /set up in Settings/ })).toHaveCount(0) // all three are ready there
  await expect(page.getByText('can only run on the server')).toHaveCount(0)
  await rail.getByRole('button', { name: 'Cursor', exact: true }).click()
  await page.getByRole('option', { name: /Default|Auto/ }).first().click()
  await expect(ncs.getByRole('button', { name: /^Engine and model: Cursor/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // back on the server: its own cached list again (Codex is not set up there)
  await ncs.getByTestId('env-picker').getByRole('combobox', { name: 'Run on' }).click()
  await page.getByRole('option', { name: /sliger-ubuntu/ }).click()
  await trigger.click()
  await expect(rail.getByRole('button', { name: /^Codex, set up in Settings$/ })).toBeVisible()
})
