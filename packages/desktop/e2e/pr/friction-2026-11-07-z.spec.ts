import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

// Z3: an old chat's reply leaves a pointer in the current chat. Z4: the Coding tab follows last activity.
// Coding sessions are STUBBED at fetch (no real claude, no PTY): /api/claude-code/{sessions,config} and /api/tasks.
const DAY = 86_400_000

type Scenario = { sessions: Record<string, unknown>[]; tasks: Record<string, unknown>[] }
const session = (agentId: string, over: Record<string, unknown> = {}) => ({
  id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'stopped', live: false,
  files: [], costUsd: 0.12, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - DAY, endedAt: Date.now() - DAY + 60_000, ...over,
})
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ config }) => {
    let raw: string | null = null
    try { raw = localStorage.getItem('e2e.z') } catch { /* */ }
    if (!raw) return // inert unless this test set it (the fixture clears localStorage)
    const sc = JSON.parse(raw) as { sessions: any[]; tasks: any[] }
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url, location.href).pathname
      const m = path.match(/^\/api\/claude-code\/sessions\/([^/]+)(?:\/(\w+))?$/)
      if (m) {
        const s = sc.sessions.find((x) => x.id === m[1])
        if (s && m[2] === 'events') return json([])
        if (s && m[2] === 'term') return json({ text: '', next: 0, reset: false, source: 'log' })
        if (s && !m[2]) return json(s)
      }
      if (path === '/api/claude-code/sessions') return json(sc.sessions)
      if (path === '/api/claude-code/config') return json(config)
      if (path === '/api/tasks') return json(sc.tasks)
      return orig(input, init)
    }
  }, { config: CONFIG })
})
test.afterEach(async ({ page }) => { await page.evaluate(() => { try { localStorage.removeItem('e2e.z') } catch { /* */ } }).catch(() => {}) })

async function load(page: Page, sc: Scenario) {
  await page.evaluate((v) => localStorage.setItem('e2e.z', JSON.stringify(v)), sc)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const openBot = async (page: Page, id: string) => {
  await page.locator(`.rail [data-id="${id}"]`).click()
  const show = page.getByRole('button', { name: 'Show side panel' })
  if (await show.isVisible().catch(() => false)) await show.click()
}
const codingTab = (page: Page) => page.getByRole('tab', { name: 'Coding' })

test('Z4: a session created 8 days ago that ran an hour ago keeps the Coding tab', async ({ page, env }) => {
  const created = Date.now() - 8 * DAY
  await load(page, {
    sessions: [session(env.throwaway, { id: 'resumed', title: 'Ran today', createdAt: created, endedAt: created + 1000 })],
    tasks: [{ id: 't-resumed', agentId: env.throwaway, kind: 'cli', title: 'Ran today', status: 'done', startedAt: Date.now() - 3_600_000, endedAt: Date.now() - 3_000_000, handle: 'claude-code:resumed' }],
  })
  await openBot(page, env.throwaway)
  await expect(codingTab(page)).toBeVisible({ timeout: 10_000 })
  await codingTab(page).click()
  await expect(page.locator('[data-testid="coding-session"]', { hasText: 'Ran today' })).toBeVisible()
})

test('Z4: a session a restart cut off keeps the Coding tab and Resume, however old; one ended long ago does not', async ({ page, env }) => {
  await load(page, { sessions: [session(env.throwaway, { title: 'Cut off long ago', state: 'idle', createdAt: Date.now() - 20 * DAY, endedAt: undefined })], tasks: [] })
  await openBot(page, env.throwaway)
  await expect(codingTab(page)).toBeVisible({ timeout: 10_000 })
  await codingTab(page).click()
  await page.locator('[data-testid="coding-session"]', { hasText: 'Cut off long ago' }).click()
  await expect(page.locator('.code-page').getByRole('button', { name: 'Resume', exact: true })).toBeVisible({ timeout: 10_000 })
  await load(page, { sessions: [session(env.throwaway, { title: 'Ended long ago', createdAt: Date.now() - 30 * DAY, endedAt: Date.now() - 30 * DAY + 60_000 })], tasks: [] })
  await openBot(page, env.throwaway)
  await page.waitForTimeout(1500)
  await expect(codingTab(page)).toHaveCount(0)
})

test('Z3: a reply that lands in the previous chat leaves one notice in the new chat saying where it is', async ({ page, env }) => {
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ 'z3-hold': { match: 'z3 old chat question', tool: 'calendar_list', input: {}, reply: 'Z3 answer in the old chat', holdMs: 5000 }, ...JSON.parse(before) }, null, 2))
  try {
    await openBot(page, env.throwaway)
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('z3 old chat question'); await box.press('Enter')
    await expect(page.getByText('z3 old chat question').first()).toBeVisible()
    await page.keyboard.press('ControlOrMeta+n')
    const confirm = page.getByRole('button', { name: /^(New chat|Start new chat|Confirm)$/ })
    if (await confirm.first().isVisible({ timeout: 1500 }).catch(() => false)) await confirm.first().click()
    const note = page.locator('.transcript').getByText(/in the previous conversation/)
    await expect(note).toHaveCount(1, { timeout: 30_000 })
    await expect(page.locator('.transcript').getByText('Z3 answer in the old chat')).toHaveCount(0)
    await page.locator('.transcript').getByRole('button', { name: 'Show previous conversation' }).click()
    await expect(page.locator('.transcript').getByText('Z3 answer in the old chat')).toBeVisible()
  } finally { writeFileSync(env.fakeScript, before) }
})
