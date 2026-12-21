import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'

// BG-DD round 4 capture spec (round 2 of the shots): the surfaces round 3 could not seed. Not in the product tree.
// BGDD_SHOTS=<dir> BGDD_LABEL=before|after. Names: <label>/<surface>-<project>.png
const dir = process.env.BGDD_SHOTS!
const label = process.env.BGDD_LABEL ?? 'after'
const out = join(dir, label)
mkdirSync(out, { recursive: true })
const mod = 'ControlOrMeta'

async function snap(page: Page, name: string, target?: Locator) {
  const file = `${out}/${name}-${test.info().project.name}.png`
  const box = target ? await target.boundingBox() : null
  if (target && box) await page.screenshot({ path: file, clip: { x: Math.max(0, box.x - 6), y: Math.max(0, box.y - 6), width: box.width + 12, height: box.height + 12 } }) // clip: a Locator shot waits for a stable element, which a busy composer never is
  else await page.screenshot({ path: file })
  console.log('SHOT', file)
}
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
const hdr =(token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })

const PR_URL = 'https://github.com/acme/widgets/pull/42'
const row = (n: number, title: string, extra: object = {}) => ({ url: `https://github.com/acme/widgets/pull/${n}`, number: n, title, repo: 'acme/widgets', author: 'octo', draft: false, state: 'open', updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(), labels: ['bug', 'ui'], decision: 'REVIEW_REQUIRED', checks: 'SUCCESS', additions: 40, deletions: 7, reviewers: ['reviewer-one'], mergeable: 'MERGEABLE', ...extra })

test('pull requests: rows and detail (remove control)', async ({ page }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  await page.addInitScript(({ prUrl, rows, detail }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === '/api/pulls') return json({ me: 'octo', review: rows.slice(0, 2), authored: rows.slice(2), others: [] })
      if (p === '/api/pulls/view') return json(detail)
      if (p === '/api/pulls/config') return json({ config: { mergeMethod: 'squash', repoMethods: {}, machineId: 'm', mode: 'act' }, machines: [] })
      if (p === '/api/pulls/stack') return json({ stack: null })
      if (p === '/api/pulls/options') return json({ labels: [{ name: 'bug', color: 'd73a4a' }], people: ['reviewer-one'], teams: [] })
      if (p === '/api/pulls/artifacts') return json({ items: [], hasNextPage: false })
      if (p.startsWith('/api/pulls')) return json({})
      return orig(input, init)
    }
    void prUrl
  }, { prUrl: PR_URL, rows: [row(41, 'Fix the toast dismiss overlap'), row(42, 'Add stash badge to the composer'), row(43, 'Tidy composer placeholder', { draft: true })], detail: { ...row(42, 'Add stash badge to the composer'), id: 'PR_1', body: 'Moves the stash count to a corner badge.', base: 'main', head: 'fix/stash', sha: 'abc1234', autoMerge: false, mergeState: 'CLEAN', cross: false, maintainerEdits: true, commits: [{ sha: 'abc1234', subject: 'Badge the stash count' }], reactions: [], checkRuns: [{ name: 'ci', state: 'SUCCESS', url: 'https://example.test/ci' }], timeline: [], breakdown: { code: 40, tests: 10, mocks: 0, generated: 0, docs: 0 } } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').getByText('Pull requests', { exact: true }).first().click({ timeout: 10_000 }).catch(async () => { await page.getByRole('button', { name: /Pull requests/ }).first().click() })
  const main = page.locator('.pr-main').first()
  await expect(main).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(600)
  await page.locator('.pr-row').first().evaluate((el) => el.scrollIntoView({ block: 'start' })) // 760x480: the filter column fills the stage, so scroll the rows into view
  await page.waitForTimeout(400)
  await snap(page, 'pr-rows-window')
  await snap(page, 'pr-rows', page.locator('.pr-row').first())
  await main.click()
  await page.waitForTimeout(1200)
  await snap(page, 'pr-detail-window')
  await page.getByText('Labels', { exact: true }).first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await snap(page, 'pr-detail-labels-window')
  await page.getByText('Reviewers', { exact: true }).first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await snap(page, 'pr-detail-reviewers-window')
  const rm = page.locator('.pr-badge .pr-link').first()
  if (await rm.count()) await snap(page, 'pr-detail-remove', rm.locator('xpath=..'))
})

test('Bot chat: sysline, thread chip, context ring', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: hdr(env.token) })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const e = (seq: number, entryId: string, body: unknown) => ({ seq, updatedSeq: seq, entryId, agentId, sessionId, createdAt: now - (10 - seq) * 1000, body })
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === `/api/agents/${agentId}/transcript`) return json({ entries: [
        e(1, 'u1', { kind: 'user_text', text: 'Please start a coding session' }),
        e(2, 'a1', { kind: 'assistant_text', text: 'Started it. Follow along in [this thread](boathouse://thread/agent-1/sess-1) or review the [pull request](https://github.com/acme/widgets/pull/42).' }),
        e(3, 'sys1', { kind: 'event_line', text: 'Started a coding session: Add greeting helper', open: { kind: 'code', id: 's1' } }),
      ] })
      if (u.pathname === `/api/agents/${agentId}/context`) return json({ used: 124000, window: 200000, model: 'claude-sonnet-4-5', breakdown: [{ label: 'System prompt', tokens: 8000 }, { label: 'Messages', tokens: 116000 }], compactions: 0 })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.waitForTimeout(1500)
  await snap(page, 'bot-chat-window')
  const sys = page.locator('button.sysline').first()
  if (await sys.count()) await snap(page, 'sysline', sys.locator('xpath=..'))
  const chip = page.locator('.md-chip').first()
  if (await chip.count()) await snap(page, 'thread-chip', chip.locator('xpath=..'))
  const ring = page.locator('.ctx-ring, [data-testid="context-ring"], .ctx-btn').first()
  if (await ring.count()) await snap(page, 'context-ring', ring.locator('xpath=ancestor::*[contains(@class,"composer")][1]'))
})

test('code session: Files crumbs, model fallback link, thread chip', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  await page.addInitScript(({ agentId }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const events = [
      { seq: 1, at: now - 5000, kind: 'note', text: 'Owner: add a greeting helper', from: 'owner', first: true },
      { seq: 2, at: now - 4000, kind: 'text', text: 'Done: see [the thread](boathouse://thread/agent-1/sess-1) and commit `a1b2c3d`.' },
      { seq: 3, at: now - 3000, kind: 'result', costUsd: 0.4, turns: 1, durationMs: 20_000, subtype: 'success' },
    ]
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state: 'idle', live: false, files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, context: { pct: 62, tokens: 124000, max: 200000 }, ccMode: 'default', usingFallback: { until: now + 3_600_000, model: 'claude-haiku-4-5', from: 'claude-sonnet-4-5' } })
    const tree = [{ name: 'src', path: 'src', type: 'dir' }, { name: 'README.md', path: 'README.md', type: 'file', size: 12 }, { name: 'greeting.ts', path: 'src/greeting.ts', type: 'file', size: 40 }]
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'sys-1', agentId, sessionId: 'x', createdAt: now, body: { kind: 'event_line', text: 'Started a coding session: Add greeting helper', open: { kind: 'code', id: 's1' } } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(events.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      if (p.startsWith('/api/claude-code/sessions/s1/files')) { const path = u.searchParams.get('path') ?? ''; return json({ entries: path === 'src' ? [tree[2]] : tree, path, text: 'export const hi = () => "hello"\n', binary: false, truncated: false }) }
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.waitForTimeout(1000)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${mod}+i`)
  await setLayout(page, 'full')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  await snap(page, 'code-session2-window')
  const fb = tab.locator('.ct-fallback').first()
  if (await fb.count()) await snap(page, 'model-fallback', fb.locator('xpath=..'))
  const chip = tab.locator('.md-chip').first()
  if (await chip.count()) await snap(page, 'thread-chip-code', chip.locator('xpath=..'))
  const files = tab.getByRole('button', { name: /^Files$/ }).first()
  if (await files.count()) {
    await files.click().catch(() => {})
    await page.waitForTimeout(800)
    await tab.getByText('src', { exact: true }).first().click().catch(() => {})
    await page.waitForTimeout(500)
    await tab.getByText('greeting.ts', { exact: true }).first().click().catch(() => {})
    await page.waitForTimeout(1000)
    await snap(page, 'files-crumbs-window')
    const crumbs = tab.locator('.fv-crumbs').first()
    if (await crumbs.count()) await snap(page, 'files-crumbs', crumbs.locator('xpath=..'))
  }
})

test('browser: bookmark star on and edit bubble', async ({ page, env }) => {
  test.setTimeout(120_000)
  test.skip(test.info().project.name.includes('nokeys'))
  void env
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${mod}+i`)
  const star = page.locator('.ab-star').first()
  if (!(await star.count())) return
  await snap(page, 'ab-star-window')
  await star.click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(600)
  await snap(page, 'ab-star-clicked-window')
})
