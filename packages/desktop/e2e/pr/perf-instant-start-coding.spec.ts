import { expect, stubApi, test } from '../fixtures'
import type { Page } from '@playwright/test'

// New tab → /c must not wait on the server: the engines, folders and computers are prefetched when the app loads, kept in a renderer cache (and saved), and refreshed quietly.
// The server's engines route is made to take 3 s here; the box must still be usable at once from the cache, then update in place when the slow answer lands.
const box = (page: Page) => page.getByTestId('newtab').getByRole('combobox')
const SLOW_MS = 3000
const REPO = { id: 'r1', label: 'demo', path: '/tmp/demo', base: 'main' }

type Mode = { engines: 'pass' | 'slow'; enginesCalls: number; refuse: boolean }
async function setup(page: Page): Promise<Mode> {
  const m: Mode = { engines: 'pass', enginesCalls: 0, refuse: false }
  await stubApi(page, /^\/api\/claude-code\/start-engines$/, async () => {
    m.enginesCalls++
    if (m.engines === 'pass') return undefined
    await new Promise((r) => setTimeout(r, SLOW_MS))
    return { json: { engines: [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', efforts: [], models: [{ id: 'default', label: 'Default', isDefault: true }, { id: 'late', label: 'Late arrival' }] }], at: Date.now(), stale: false } }
  })
  await stubApi(page, /^\/api\/claude-code\/config$/, ({ method }) => (method === 'GET' ? { json: { repos: [REPO], auth: 'cli' } } : undefined))
  await stubApi(page, /^\/api\/claude-code\/sessions$/, ({ method }) => (method === 'POST' && m.refuse ? { status: 409, json: { error: 'Claude Code is not ready any more, so nothing was started. Sign in to Claude Code in Settings → Models.' } } : undefined))
  return m
}
async function openCoding(page: Page, bot: string): Promise<number> {
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.getByTestId('new-tab-btn').click()
  await expect(page.getByTestId('newtab')).toBeVisible()
  await box(page).fill('/c')
  await expect(page.getByTestId('newtab').getByRole('option').first()).toContainText('Start coding session')
  const t0 = Date.now()
  await box(page).press('Enter')
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toBeVisible({ timeout: 2000 })
  return Date.now() - t0
}

test('/c shows the engines from the cache with no spinner while the server takes 3 s, then updates in place', async ({ page, env, boot }) => {
  test.setTimeout(120_000)
  const m = await setup(page)
  await boot() // the app loads and prefetches the real answer into the cache
  await expect.poll(() => page.evaluate(() => localStorage.getItem('boathouse.swr.code.engines') !== null), { timeout: 15_000 }).toBe(true)

  m.engines = 'slow'
  const before = m.enginesCalls
  await page.reload() // a relaunch: memory is empty, the saved copy is the only thing there; the revalidation now takes 3 s
  await page.locator('.rail').waitFor()
  const ms = await openCoding(page, env.throwaway)
  console.log(`/c to usable box: ${ms} ms (server engines route held for ${SLOW_MS} ms)`)
  expect(ms, 'interactive without waiting for the slow route').toBeLessThan(1000)
  await expect(page.getByText('Checking your coding engines…')).toHaveCount(0)
  await expect(page.getByTestId('ncs').getByRole('button', { name: /^Engine and model/ })).toBeVisible()
  await expect.poll(() => m.enginesCalls).toBeGreaterThan(before) // it did ask again, quietly
  // not updated yet: the slow answer is still on its way
  await page.getByTestId('ncs').getByRole('button', { name: /^Engine and model/ }).click()
  await expect(page.getByRole('option', { name: 'Late arrival' })).toHaveCount(0)
  // ...then the new list lands in the open picker without any action
  await expect(page.getByRole('option', { name: 'Late arrival' })).toBeVisible({ timeout: SLOW_MS + 5000 })
})

test('an engine the cache showed as ready that the server refuses at start: clear error, and the list is refreshed', async ({ page, env, boot }) => {
  test.setTimeout(120_000)
  const m = await setup(page)
  await boot()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('boathouse.swr.code.engines') !== null), { timeout: 15_000 }).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await openCoding(page, env.throwaway)
  m.refuse = true
  const calls = m.enginesCalls
  const input = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await input.fill('add a health route')
  await input.press('Enter')
  await expect(page.getByTestId('ncs').getByRole('alert')).toContainText('not ready any more, so nothing was started')
  await expect.poll(() => m.enginesCalls, { message: 'the refusal refreshes the cached list' }).toBeGreaterThan(calls)
})
