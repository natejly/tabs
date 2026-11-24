import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'

// Round 7 leftovers: grouped session-start notices, date headers in Sessions, the rail label shown once, the inline approval row hidden under its card, and a fresh install that opens quietly.
// Notices, sessions and the approval are stubbed (deterministic); the rail and the fresh install are real. Shots go to SHOTS.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/r7-rest'
mkdirSync(SHOTS, { recursive: true })
test.beforeEach(({}, info) => {
  test.skip(!['large-dark', 'large-light', 'small-light'].includes(info.project.name), 'three projects are enough')
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
})

const agentsOf = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string; isMain?: boolean; currentSessionId: string }[]

async function stub(page: Page, agentId: string, sessionId: string, o: { notices?: boolean; approval?: boolean }) {
  await page.addInitScript(({ agentId, sessionId, o }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const DAY = 86_400_000
    const entry = (n: number, body: unknown) => ({ seq: n, updatedSeq: n, entryId: `r7-${n}`, agentId, sessionId, createdAt: now - 100_000 + n * 1000, body })
    const note = (t: string) => ({ kind: 'notice', text: t })
    const entries = o.notices ? [
      entry(1, { kind: 'user_message', text: 'start a few sessions', initiator: 'user' }),
      entry(2, note('Shared "Refactor the authentication module" with this Bot.')), // an old row: still groups
      entry(3, note('Started coding session "Fix the login redirect"')),
      entry(4, note('Started coding session "Write the migration guide for the new settings"')),
      entry(5, { kind: 'assistant_text', text: 'Started three sessions.', streaming: false }),
      entry(6, note('Started coding session "One more, on its own"')),
    ] : [entry(1, { kind: 'notice', text: 'Stubbed' })]
    const mk = (id: string, title: string, ago: number, extra: Record<string, unknown> = {}) => ({ id, agentId, repoId: 'r1', cwd: '/repo', title, prompt: 'p', source: 'user', engine: 'claude-code', state: 'idle', live: false, phase: 'done', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - ago - 1000, endedAt: now - ago, ...extra })
    const waiting = { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf build && echo hi', detail: 'rm -rf build && echo hi' }
    const sessions: Record<string, any> = o.approval
      ? { s1: mk('s1', 'Needs approval', 1000, { state: 'waiting', live: true, phase: 'needs_you', waiting }) }
      : { s1: mk('s1', 'Fixed the login redirect', 60_000), s2: mk('s2', 'Wrote the migration guide', DAY + 3_600_000), s3: mk('s3', 'Refactored settings', 3 * DAY), s4: mk('s4', 'Old spike on caching', 30 * DAY) }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries, hasMore: false })
      if (p === '/api/claude-code/sessions') return json(Object.values(sessions))
      const m = /^\/api\/claude-code\/sessions\/(s\d)(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[2] ?? ''
        if (rest === '') return json(sessions[m[1]!])
        if (rest === '/events') return json(o.approval ? [{ seq: 1, at: now - 5000, kind: 'note', text: 'Owner: clean up', from: 'owner', first: true }, { seq: 2, at: now - 4000, kind: 'tool_use', id: 'z1', name: 'Bash', input: { command: waiting.command } }] : [])
        if (rest === '/approval') return json({ kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Run a command', detail: waiting.detail, command: waiting.command, status: 'pending', createdAt: now, href: `chat/${agentId}`, inline: false, actionHash: 'h', botId: agentId, agentId })
        if (rest === '/git') return json({ branch: 'b', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'b', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId, o })
}

const openBot = async (page: Page, id: string) => {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
}
const openSessions = async (page: Page) => {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.top-rail [data-pin="sessions"]').click()
  await expect(page.getByTestId('sessions-panel')).toBeVisible()
}

test('3+ session-start notices fold into one line that expands; a lone one stays a line', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const a = (await agentsOf(env)).find((x) => x.id === env.throwaway)!
  await stub(page, a.id, a.currentSessionId, { notices: true })
  await page.reload()
  await openBot(page, a.id)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) === 'on') await page.keyboard.press('ControlOrMeta+i')
  const group = page.locator('.notice-group')
  await expect(group).toHaveCount(1)
  await expect(group.locator('summary')).toHaveText('3 coding sessions started')
  await expect(group.locator('.notice').first()).toBeHidden() // folded
  await page.screenshot({ path: `${SHOTS}/notices-folded-${info.project.name}.png` })
  await group.locator('summary').click()
  await expect(group.locator('.notice').first()).toBeVisible()
  await expect(group.locator('.notice')).toHaveCount(3)
  await expect(group).toContainText('Started coding session "Refactor the authentication module"') // old wording is reworded
  await expect(page.locator('.transcript .notice').filter({ hasText: 'One more, on its own' })).toHaveCount(1) // fewer than 3: as today, outside the group
  await expect(page.locator('.transcript')).not.toContainText('with this Bot')
  await page.screenshot({ path: `${SHOTS}/notices-open-${info.project.name}.png` })
})

test('Sessions lists date headers: Today, Yesterday, This week, Earlier', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const a = (await agentsOf(env)).find((x) => x.id === env.throwaway)!
  await stub(page, a.id, a.currentSessionId, {})
  await page.reload()
  await openBot(page, a.id)
  await openSessions(page)
  await expect(page.getByTestId('sessions-date')).toHaveText(['Today', 'Yesterday', 'This week', 'Earlier'])
  await expect(page.getByTestId('sessions-date').first()).toHaveCSS('text-transform', 'none')
  await page.screenshot({ path: `${SHOTS}/sessions-${info.project.name}.png` })
})

test('the rail hover shows the full Bot name once, with its status', async ({ page, env }) => {
  const long = (await agentsOf(env)).find((x) => x.name.startsWith('Quarterly'))!
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${long.id}"]`).hover()
  const tip = page.locator('.ui-tip')
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('Ready')
  const text = await tip.innerText()
  expect(text.split(long.name).length - 1).toBe(1)
  expect(text).not.toMatch(/Quarterly Financial\s*·/) // no second line repeating the name's first words
  expect(text).not.toContain('…')
})

test('a pending approval shows as its card only: the inline "Waiting for approval" row is hidden', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const a = (await agentsOf(env)).find((x) => x.id === env.throwaway)!
  await stub(page, a.id, a.currentSessionId, { approval: true })
  await page.reload()
  await openBot(page, a.id)
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab.locator('.approval.pending')).toBeVisible()
  await expect(tab.getByTestId('tl-approval')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/approval-${info.project.name}.png` })
})

test('wide window: the Bot chat column is at least 880 px and the composer matches it', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-dark')
  await openBot(page, env.throwaway)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) === 'on') await page.keyboard.press('ControlOrMeta+i')
  await setMainSize(env.app, page, 2560, 1400)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(2560)
  const w = await page.evaluate(() => [document.querySelector('.transcript-col')!.getBoundingClientRect().width, document.querySelector('.composer')!.getBoundingClientRect().width])
  expect(w[0]).toBeGreaterThanOrEqual(880)
  expect(Math.abs(w[0]! - w[1]!)).toBeLessThan(2)
  await page.screenshot({ path: `${SHOTS}/chat-2560.png` })
})

test('a fresh install opens without a list of setup problems', async ({ page, env }, info) => {
  test.skip(info.project.name !== 'large-light')
  test.setTimeout(90_000)
  await page.waitForTimeout(18_000) // the health check runs 15 s after boot
  const main = (await agentsOf(env)).find((x) => x.isMain)!
  const t = await (await fetch(`${env.url}/api/agents/${main.id}/transcript`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { entries: { body: { kind: string; text?: string; title?: string } }[] }
  expect(JSON.stringify(t.entries)).not.toMatch(/need a look|is not connected|Claude CLI is missing/)
  await page.locator(`.rail-bot[data-id="${main.id}"]`).click()
  await page.screenshot({ path: `${SHOTS}/fresh-first-screen.png` })
})
