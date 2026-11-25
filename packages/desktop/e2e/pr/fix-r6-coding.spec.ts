import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Round 6 coding fixes, with STUBBED sessions and routes so every state is deterministic: Review beside the transcript, the Diff header and its Commit button, a visible Rewind action,
// the engine shown once, a steer that settles the interrupted ask, and a Bot switch that brings the session tab back. Dark and light shots go to the scratchpad.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/r6b-fix-shots'
const DIFF = [
  { path: 'src/greeting.ts', status: 'A', patch: '@@ -0,0 +1,2 @@\n+export const greet = (n: string) => `Hi ${n}`\n+export const shout = (n: string) => greet(n).toUpperCase()\n' },
  { path: 'src/greeting.test.ts', status: 'A', patch: "@@ -0,0 +1,2 @@\n+import { greet } from './greeting'\n+console.assert(greet('a') === 'Hi a')\n" },
]

async function stub(page: import('@playwright/test').Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId, DIFF }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'greeting-helper', costUsd: 0.31, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: ['src/greeting.ts', 'src/greeting.test.ts'], result: { at: now, base: 'origin/main', branch: 'greeting-helper', commitsAhead: 0, filesChanged: 2, insertions: 4, deletions: 0, dirty: true } }
    const sessions: Record<string, unknown> = {
      s1: { ...base, id: 's1', title: 'Add a greeting helper', engine: 'claude-code', state: 'idle', live: false, phase: 'ready' },
      s2: { ...base, id: 's2', title: 'Codex patch', engine: 'codex', model: 'codex', state: 'idle', live: false, phase: 'ready' },
      s3: { ...base, id: 's3', title: 'Steered run', engine: 'claude-code', state: 'running', live: true, phase: 'running', step: 'Thinking' },
    }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const events: Record<string, unknown[]> = {
      s1: [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: add a greeting helper', from: 'owner', first: true }), ev(3, { kind: 'result', costUsd: 0.2, turns: 1, durationMs: 1000, subtype: 'success' }), ev(4, { kind: 'note', text: 'Owner: now a test', from: 'owner' }), ev(5, { kind: 'result', costUsd: 0.31, turns: 2, durationMs: 1000, subtype: 'success' })],
      s3: [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: slow', from: 'owner', first: true }), ev(3, { kind: 'note', text: 'Owner (queued): also add a README', from: 'owner' }), ev(4, { kind: 'tool_use', toolUseId: 't1', name: 'Bash', input: { command: 'sleep 1' } }), ev(5, { kind: 'note', text: 'Owner: use tabs not spaces', from: 'owner' }), ev(6, { kind: 'note', text: 'Skipped: Bash (you steered)' }), ev(7, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 1000, subtype: 'success', steered: true })],
    }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'r6-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json(Object.values(sessions))
      const m = /^\/api\/claude-code\/sessions\/(s\d)(\/.*)?$/.exec(p)
      if (m) {
        const id = m[1]!, rest = m[2] ?? ''
        if (rest === '') return json(sessions[id])
        if (rest === '/events') return json(events[id] ?? [])
        if (rest === '/rewind-points') return json({ points: id === 's1' ? [{ turn: 1, seq: 3, conversation: true }] : [] })
        if (rest === '/diff') return json({ base: 'origin/main', files: DIFF })
        if (rest === '/git') return json({ branch: 'greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github' })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'greeting-helper', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId, DIFF })
}

async function openSession(page: import('@playwright/test').Page, env: { throwaway: string }, id: string) {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  return tab
}

test.beforeEach(async ({ page, env }) => {
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
})

test('Review opens the Diff beside the transcript, with "N files · +A −D" and a Commit button that opens the commit sheet', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await openSession(page, env, 's1')
  const review = tab.getByTestId('ct-review')
  await expect(review).toBeVisible()
  await review.click()
  const diff = page.getByTestId('cd-summary').first()
  await expect(diff).toContainText('2 files')
  await expect(diff).toContainText('+4')
  await expect(page.locator('.stage-body[data-stacked]')).toHaveCount(0)
  const t = (await tab.boundingBox())!, d = (await page.locator('.cd').boundingBox())!
  expect(d.x).toBeGreaterThanOrEqual(t.x + t.width - 2) // beside, not under
  expect(d.height).toBeGreaterThan(t.height * 0.8) // full height
  await page.screenshot({ path: `${SHOTS}/e2e-review-${info.project.name}.png` })
  await page.getByTestId('cd-commit').click()
  await expect(page.getByRole('dialog', { name: /Commit/ })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/e2e-review-sheet-${info.project.name}.png` })
})

test('the turn divider has a visible Rewind action', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await openSession(page, env, 's1')
  const rw = tab.getByTestId('rewind-to-here')
  await expect(rw).toBeVisible()
  await expect(rw).toHaveCSS('opacity', '1')
  await expect(rw.locator('svg')).toHaveCount(1) // a clear icon, not a bare underlined link
  await expect(rw).toHaveCSS('text-decoration-line', 'none')
  await page.screenshot({ path: `${SHOTS}/e2e-rewind-${info.project.name}.png` })
})

test('a Codex session names the engine once (on the model chip)', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await openSession(page, env, 's2')
  const meta = (await tab.locator('.ct-composer .ct-bar').innerText()).split(/\s+/).filter((w) => /^codex$/i.test(w))
  expect(meta).toHaveLength(1)
  await page.screenshot({ path: `${SHOTS}/e2e-codex-header-${info.project.name}.png` })
})

test('a steered session leaves Needs you: the cut-short turn is not an end, the ask is shown as skipped', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await openSession(page, env, 's3')
  await expect(tab.getByText('Skipped: you steered')).toBeVisible()
  await expect(tab.getByText('Queued', { exact: true })).toBeVisible() // still queued: the cut turn did not consume it
  await expect(tab.getByTestId('tl-approval')).toHaveCount(0)
  await expect(tab.locator('.ct-head')).not.toContainText('Needs you')
  await page.screenshot({ path: `${SHOTS}/e2e-steer-${info.project.name}.png` })
})

test('switching Bots and back brings the Stage tabs and the front session tab back', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  await openSession(page, env, 's1')
  const label = async () => (await page.locator('.top-rail [role=tab][aria-selected=true]').first().innerText()).trim()
  expect(await label()).toContain('Add a greeting helper')
  const tabsBefore = await page.locator('.top-rail [role=tab]').count()
  const other = page.locator('.rail-bot').filter({ hasNot: page.locator(`[data-id="${env.throwaway}"]`) }).first()
  await other.click()
  await page.waitForTimeout(800)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.getByTestId('code-session').last()).toBeVisible()
  expect(await label()).toContain('Add a greeting helper')
  expect(await page.locator('.top-rail [role=tab]').count()).toBe(tabsBefore)
  await page.screenshot({ path: `${SHOTS}/e2e-botswitch-${info.project.name}.png` })
})
