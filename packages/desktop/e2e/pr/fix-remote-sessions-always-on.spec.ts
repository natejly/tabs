import type { Page } from '@playwright/test'
import { expect, stubApi, test } from '../fixtures'
import { openSessions } from '../stage'

// Sessions on a computer are owned by the server on that computer: the start box never says a session "pauses while <this computer> is closed". A computer with a server of its own says it keeps going
// without the others; one that is still being linked says so by name. Computer names are the owners' own (nothing assumes which computer is which). /machines is stubbed: no second computer here.
test.use({ keys: false })
const MACHINES = {
  defaultId: 'srv',
  machines: [
    { id: 'srv', label: 'computer-one', platform: 'linux', online: true, server: true, canRun: true },
    { id: 'owned', label: 'computer-two', platform: 'darwin', online: true, server: false, canRun: true, peerId: 'p1' },
    { id: 'daemon-only', label: 'computer-three', platform: 'linux', online: true, server: false, canRun: true },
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

test('start box: no "pauses while closed" banner; names each computer and says who keeps the session going', async ({ page }) => {
  test.setTimeout(120_000)
  await page.evaluate(() => { localStorage.removeItem('boathouse.newtab.coding') })
  await stubEngines(page)
  await stubApi(page, /^\/api\/claude-code\/config$/, () => ({ json: { repos: [], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli' } }))
  await stubApi(page, /^\/api\/claude-code\/machines$/, () => ({ json: MACHINES }))
  await stubApi(page, /^\/api\/claude-code\/machine$/, () => ({ json: { ok: true } }))
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  const picker = ncs.getByTestId('env-picker').getByRole('combobox', { name: 'Run on' })

  await picker.click()
  await page.getByRole('option', { name: /computer-two/ }).click()
  await expect(ncs.getByTestId('env-owner')).toContainText("Runs under computer-two's own Tabs server: it keeps going when other computers are closed.")

  await picker.click()
  await page.getByRole('option', { name: /computer-three/ }).click()
  await expect(ncs.getByTestId('env-owner')).toContainText("Linking computer-three's own Tabs server so the session keeps going without computer-one")
  await expect(ncs).not.toContainText('pauses while')
})
