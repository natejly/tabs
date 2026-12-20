import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSessions } from '../stage'

// Sessions read as one list by recency (project on each row, no project headings); an approval card the owner answered leaves the chat, an auto decision keeps its line.
// Sessions, repos and the transcript are stubbed so the order and the cards are deterministic.
test.beforeEach(({}, info) => {
  test.skip(!['small-dark', 'small-light'].includes(info.project.name), 'two projects are enough (this display is smaller than the large window)')
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
})

const agentsOf = async (env: { url: string; token: string }) => (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; currentSessionId: string }[]

async function stub(page: Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const ap = (n: number, status: string, decidedBy: string, title: string) => ({ seq: n, updatedSeq: n, entryId: `fs-${n}`, agentId, sessionId, createdAt: now - 100_000 + n * 1000, body: { kind: 'approval', approvalId: `ap${n}`, toolUseId: `t${n}`, surface: 'host_shell', title, summary: 'ls', detail: 'ls', status, decidedBy } })
    const entries = [
      { seq: 1, updatedSeq: 1, entryId: 'fs-1', agentId, sessionId, createdAt: now - 100_000, body: { kind: 'user_message', text: 'list the folder', initiator: 'user' } },
      ap(2, 'approved', 'user', 'Owner approved this one'),
      ap(3, 'denied', 'user', 'Owner denied this one'),
      ap(4, 'auto_approved', 'auto-review', 'Auto review approved this one'),
    ]
    const mk = (id: string, repoId: string, title: string, ago: number) => ({ id, agentId, repoId, cwd: '/repo', title, prompt: 'p', source: 'user', engine: 'claude-code', state: 'idle', live: false, phase: 'done', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - ago - 1000, endedAt: now - ago })
    const sessions = [mk('s1', 'r1', 'Alpha older', 50_000), mk('s2', 'r2', 'Beta newest', 1_000), mk('s3', 'r1', 'Alpha newer', 10_000)]
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries, hasMore: false })
      if (p === '/api/claude-code/sessions') return json(sessions)
      if (p === '/api/claude-code/config') { const r = (await orig(input, init).then((x) => x.json()).catch(() => ({}))) as Record<string, unknown>; return json({ ...r, repos: [{ id: 'r1', label: 'alpha-repo', path: '/a' }, { id: 'r2', label: 'beta-repo', path: '/b' }] }) }
      return orig(input, init)
    }
  }, { agentId, sessionId })
}

test('answered cards leave the chat; sessions are one list by recency with the project on each row', async ({ page, env }) => {
  test.setTimeout(90_000)
  const a = (await agentsOf(env)).find((x) => x.id === env.throwaway)!
  await stub(page, a.id, a.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${a.id}"]`).click()

  const t = page.locator(`${SHOWN_CHAT} .transcript`)
  await expect(t.locator('.approval')).toHaveCount(1, { timeout: 20_000 })
  await expect(t.locator('.approval')).toContainText('Auto review approved this one')
  await expect(t).not.toContainText('Owner approved this one')
  await expect(t).not.toContainText('Owner denied this one')

  await openSessions(page)
  const list = page.getByTestId('sessions-group')
  await expect(list).toHaveCount(1)
  await expect(list.locator('[data-session]')).toHaveText([/Beta newest/, /Alpha newer/, /Alpha older/], { timeout: 15_000 })
  await expect(list.locator('[data-session="s2"]')).toContainText('beta-repo')
  await expect(list.locator('[data-session="s3"]')).toContainText('alpha-repo')
  await expect(list.locator('[data-session="s3"]')).not.toContainText('Claude Code') // the usual engine goes unnamed
})
