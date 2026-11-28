import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Coding tab cleanup. STUBBED session, routes and transcript (as fix-coding-friction-1122.spec.ts) so rows and sizes are deterministic.
// SHOT_TAG=before captures the screenshots only (run against origin/build); the default 'after' also asserts.
const TAG = process.env.SHOT_TAG ?? 'after'
const SHOTS = process.env.SHOT_DIR ?? '/private/tmp/claude-501/-Users-natejly--t3-worktrees-app-t3-f5fac1c2-892bb470ea1e0704/1bdb3edd-8d4b-4f1e-b51d-41575f7929fe/scratchpad/shots'
const T0 = 1_700_000_000_000
const ev = (seq: number, o: object) => ({ seq, at: T0 + seq * 1000, ...o })
const SKIP = 'Skip permissions: Run 5 commands: python3, sed, sed (`cd /Users/me/feature-cut/packages/server`)'
const EVENTS = (() => {
  const e: object[] = [ev(1, { kind: 'text', text: 'Starting the work. Dev server is at http://localhost:4000 and http://127.0.0.1 for now.' })]
  let s = 2
  for (let i = 0; i < 30; i++) e.push(ev(s++, { kind: 'note', text: SKIP }))
  e.push(ev(s++, { kind: 'tool_use', id: 'a1', name: 'Task', input: { description: 'Audit routes', prompt: 'Read the routes', subagent_type: 'general' } }))
  e.push(ev(s++, { kind: 'tool_use', id: 'a2', name: 'Task', input: { description: 'Write tests', prompt: 'Write them', subagent_type: 'general' } }))
  e.push(ev(s++, { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/repo/src/a.ts' } }), ev(s++, { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false }))
  e.push(ev(s++, { kind: 'text', text: 'Both helpers are working; I will wait for them.' }))
  return e
})()
const TREE = { path: '', entries: [{ name: 'src', path: 'src', kind: 'dir' }, { name: 'README.md', path: 'README.md', kind: 'file', size: 12 }], truncated: false }
const SRC = { path: 'src', entries: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file', size: 24 }], truncated: false }

async function openSession(page: Page, env: { url: string; token: string; throwaway: string }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, EVENTS, TREE, SRC }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const disk: Record<string, string> = { 'README.md': '# Readme\nhello\n', 'src/a.ts': 'export const a = 1\n' }
    const version = (t: string) => `v${t.length}:${t.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`
    ;(window as unknown as { __disk: typeof disk; __puts: unknown[] }).__disk = disk
    ;(window as unknown as { __puts: unknown[] }).__puts = []
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Orchestrate the feature cut', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'feat/feature-cut', state: 'running', live: true, step: 'Working', phase: 'working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 100_000 }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'running', live: true, phase: 'working', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 100_000 }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cf-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? EVENTS : [])
      if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }] }] })
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: true, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 12, del: 3, files: 2, base: 'main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [{ port: 24282, pid: 11, process: 'python3.13' }] })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'main', files: [] })
      if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'none' })
      if (p === '/api/claude-code/sessions/s1/files') return json(u.searchParams.get('path') === 'src' ? SRC : TREE)
      if (p === '/api/claude-code/sessions/s1/file' && method === 'GET') { const f = u.searchParams.get('path')!; const t = disk[f] ?? ''; return json({ path: f, size: t.length, binary: false, truncated: false, text: t, version: version(t) }) }
      if (p === '/api/claude-code/sessions/s1/file' && method === 'PUT') {
        const b = JSON.parse(String(init?.body)) as { path: string; text: string; version: string }
        ;(window as unknown as { __puts: unknown[] }).__puts.push(b)
        if (b.version !== version(disk[b.path] ?? '')) return json({ error: 'The file changed on disk since you opened it.' }, 409)
        disk[b.path] = b.text
        return json({ path: b.path, size: b.text.length, version: version(b.text) })
      }
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, EVENTS, TREE, SRC })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  await expect(page.getByTestId('code-session')).toBeVisible()
}

test('coding tab: before/after screens at this size and theme', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  await openSession(page, env)
  const tab = page.getByTestId('code-session')
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${SHOTS}/${TAG}-tab-${info.project.name}.png` })
  await tab.getByRole('button', { name: 'Files' }).click() // a session and its Files view: the tab group in the strip
  await expect(page.getByTestId('code-files')).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${SHOTS}/${TAG}-group-${info.project.name}.png` })
})
