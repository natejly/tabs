import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { shotPath } from '../shot'

// Transcript, coding sessions and the widget action route are STUBBED at fetch (no real claude, no PTY); Electron file:// fetches are not seen by page.route.
const REPORT = [
  'Claude Code session "Add greeting" finished its turn.',
  '## Summary of changes',
  '',
  '- added greet() to src/hello.ts',
  '- wired it into main',
  '',
  '```ts',
  'export const greet = () => "hi"',
  '```',
  '',
  '<script>window.__pwned = 1</script>',
  '',
  '![tracker](https://evil.example/x.png)',
  '',
  'Git: 1 commit since it started; no uncommitted changes.',
].join('\n')

const session = (agentId: string, over: Record<string, unknown> = {}) => ({
  id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'running', live: true,
  files: [], costUsd: 0.12, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000, ...over,
})
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }
const card = (id: string, over: Record<string, unknown>) => ({ sessionId: 's1', title: 'Add greeting', repo: 'repo', state: 'running', live: true, files: [], filesCount: 0, costUsd: 0.12, turns: 2, startedAt: Date.now() - 60_000, ...over, _id: id })

async function load(page: Page, env: { throwaway: string; url: string; token: string }, bodies: Record<string, unknown>[], sess: Record<string, unknown>[] = []) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = bodies.map((body, i) => ({ seq: i + 1, updatedSeq: i + 1, entryId: `csw${i}`, agentId: env.throwaway, sessionId, createdAt: Date.now() + i, body }))
  await page.addInitScript(({ id, entries, sess, config }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    ;(window as any).__acts = []
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${id}/transcript`) return json({ entries })
      const w = path.match(/^\/api\/widgets\/([^/]+)\/action$/)
      if (w) { (window as any).__acts.push({ id: w[1], body: JSON.parse(String(init?.body ?? '{}')) }); await new Promise((r) => setTimeout(r, 400)); return json({ ok: true }) }
      const m = path.match(/^\/api\/claude-code\/sessions\/([^/]+)(?:\/(\w+))?$/)
      if (m) {
        const s = sess.find((x: any) => x.id === m[1])
        if (s && m[2] === 'events') return json([])
        if (s && m[2] === 'term') return json({ text: '', next: 0, reset: false, source: 'log' })
        if (s && !m[2]) return json(s)
        if (s) return json({ ok: true }) // viewport/steer pings from the page
      }
      if (path === '/api/claude-code/sessions') return json(sess)
      if (path === '/api/claude-code/config') return json(config)
      return orig(input, init)
    }
  }, { id: env.throwaway, entries, sess, config: CONFIG })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
}

test('a plan-Bot report notice renders its body as sanitized markdown; head and evidence stay visible', async ({ page, env }, info) => {
  await load(page, env, [{ kind: 'notice', text: REPORT }])
  const n = page.locator('.notice-block')
  await expect(n).toBeVisible()
  await expect(n.locator('summary')).toHaveText('Claude Code session "Add greeting" finished its turn.') // the head is the folded line
  await n.locator('summary').click()
  const body = n.locator('.notice-body')
  await expect(body.locator('h2')).toHaveText('Summary of changes')
  await expect(body.locator('li')).toHaveCount(2)
  await expect(body.locator('pre code')).toContainText('export const greet')
  await expect(body).toContainText('Git: 1 commit since it started')
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined()
  await expect(n.locator('script')).toHaveCount(0)
  await expect(body.locator('img[src^="https://evil"]')).toHaveCount(0) // remote images are a chip, as in chat replies
  await page.screenshot({ path: shotPath(`coding-session-wins-notice-${info.project.name}.png`) })
})
