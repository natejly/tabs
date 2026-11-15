import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

// Coding sessions are STUBBED at fetch (no real claude, no PTY): /api/claude-code/{sessions,config}, /api/tasks and the transcript line.
// REACH_SHOTS=<dir> saves screenshots.
const SHOTS = process.env.REACH_SHOTS
const DAY = 86_400_000

type Scenario = { sessions: Record<string, unknown>[]; tasks: Record<string, unknown>[]; line?: string; hits?: Record<string, unknown>[] }
const session = (agentId: string, over: Record<string, unknown> = {}) => ({
  id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'stopped', live: false,
  files: [], costUsd: 0.12, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - DAY, endedAt: Date.now() - DAY + 60_000, ...over,
})
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }

/** Installs the stub before the page loads. State lives in the page; the scenario comes from localStorage so a reload keeps it. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ config }) => {
    let raw: string | null = null
    try { raw = localStorage.getItem('e2e.reach') } catch { /* */ }
    if (!raw) return // inert unless this test set it (the fixture clears localStorage)
    const sc = JSON.parse(raw) as { sessions: any[]; tasks: any[]; line?: string; hits?: any[] }
    const w = window as any
    w.__reachCalls = []
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url, location.href)
      const path = url.pathname
      const method = (init?.method ?? 'GET').toUpperCase()
      const m = path.match(/^\/api\/claude-code\/sessions(?:\/([^/]+)(?:\/(\w+))?)?$/)
      if (m) {
        const [, id, sub] = m
        if (!id) return json(sc.sessions)
        const s = sc.sessions.find((x) => x.id === id)
        if (!s) return orig(input, init)
        if (method === 'POST' && sub === 'stop') { w.__reachCalls.push(`stop ${id}`); Object.assign(s, { live: false, state: 'stopped' }); return json({ ok: true }) }
        if (method === 'POST' && sub === 'resume') { w.__reachCalls.push(`resume ${id}`); Object.assign(s, { live: true, state: 'running' }); return json(s) }
        if (method === 'POST' && sub === 'steer') return json({ ok: true }) // Summary is the default view and posts its terminal size here
        if (sub === 'events') return json([])
        if (sub === 'term') return json({ text: '', next: 0, reset: false, source: 'log' })
        if (!sub) return json(s)
      }
      if (path === '/api/claude-code/config') return json(config)
      if (path === '/api/tasks') return json(sc.tasks)
      if (path === '/api/search' && sc.hits) return json({ hits: sc.hits })
      if (path.endsWith('/transcript') && sc.line) {
        const r = await orig(input, init)
        const body = await r.json()
        const agentId = path.split('/')[3]
        const e = { seq: 9_000_001, updatedSeq: 9_000_001, entryId: 'reach-line', agentId, sessionId: body.entries?.[0]?.sessionId ?? 'x', createdAt: Date.now(), body: { kind: 'event_line', text: sc.line, open: { kind: 'code', id: sc.sessions[0].id } } }
        return json({ ...body, entries: [...(body.entries ?? []), e] })
      }
      return orig(input, init)
    }
  }, { config: CONFIG })
})
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { try { localStorage.removeItem('e2e.reach'); await (window as any).desktop?.setDevMode?.(false) } catch { /* */ } }).catch(() => {})
})

async function load(page: Page, sc: Scenario) {
  await page.evaluate((v) => localStorage.setItem('e2e.reach', JSON.stringify(v)), sc)
  await page.reload()
  await page.locator('.rail').waitFor()
}
const openBot = async (page: Page, id: string) => {
  await page.locator(`.rail [data-id="${id}"]`).click()
  const botName = await page.locator(`.rail [data-id="${id}"]`).first().getAttribute('aria-label')
  if (botName) await expect(page.getByRole('region', { name: `Chat with ${botName}` })).toBeVisible() // the click swaps the open Main chat (#828): the side-panel toggle below must be this Bot's
  const show = page.getByRole('button', { name: 'Show side panel' })
  if (await show.isVisible().catch(() => false)) await show.click()
}
const shot = async (page: Page, name: string, theme: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` }) } }
const codingTab = (page: Page) => page.getByRole('tab', { name: 'Coding' })

test('a Bot that never coded, or not lately, keeps the quiet pane', async ({ page, env }) => {
  await load(page, { sessions: [], tasks: [] })
  await openBot(page, env.throwaway)
  await expect(page.getByRole('tab', { name: 'Library' })).toBeVisible()
  await page.waitForTimeout(1500) // past a poll
  await expect(codingTab(page)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Details' }).click()
  await expect(page.locator('#pane-body')).toHaveText(/Nothing running/) // an idle Bot's Details tab shows only its empty state (under the "This thread" section, 98febe61)
  await load(page, { sessions: [session(env.throwaway, { createdAt: Date.now() - 30 * DAY, endedAt: Date.now() - 30 * DAY + 60_000 })], tasks: [] })
  await openBot(page, env.throwaway)
  await page.waitForTimeout(1500)
  await expect(codingTab(page)).toHaveCount(0)
})

test('⌘K: a coding task opens its Bot chat (where its card is), not Settings > Routines', async ({ page, env }) => {
  const task = { id: 'ktask', agentId: env.throwaway, kind: 'cli', title: 'Zebra refactor', status: 'failed', startedAt: Date.now() - DAY, endedAt: Date.now() - DAY + 5000, handle: 'claude-code:s1', result: 'zebra refactor failed' }
  await load(page, { sessions: [session(env.throwaway, { state: 'failed', title: 'Zebra refactor', error: 'boom' })], tasks: [task], hits: [{ kind: 'task', id: 'ktask', title: 'Zebra refactor', detail: 'failed', agentId: env.throwaway }] })
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('zebra refactor')
  const hit = page.locator('.palette-list li', { hasText: 'Zebra refactor' }).first()
  await expect(hit).toBeVisible({ timeout: 10_000 })
  await hit.click()
  await expect(page.getByRole('heading', { name: 'Routines' })).toHaveCount(0)
  await expect(page.getByTestId('chat-identity')).toBeVisible({ timeout: 10_000 })
  await expect(codingTab(page)).toHaveCount(0)
})
