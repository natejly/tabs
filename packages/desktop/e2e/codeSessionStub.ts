import type { Page } from '@playwright/test'

// Fetch stubs for one fake coding session `s1` (idle, no live engine, a shell that answers) on the throwaway Bot, so a spec can open its tab and press keys without an engine.
export const stub = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const w = window as unknown as { __shellPosts: unknown[]; __shellDeletes: string[] }
  w.__shellPosts = []; w.__shellDeletes = []
  let live = false
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo/wt', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-4-5', effort: 'high', branch: 'main', state: 'idle', live: false, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000 }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: 'main', state: 'idle', live: false, phase: 'no_changes', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 200_000 }
  const shell = { id: 'sh1', title: 'Shell 1', kind: 'shell', live: true, startedAt: now }
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname, m = (init?.method ?? 'GET').toUpperCase()
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json([])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }] }] })
    if (p === '/api/claude-code/sessions/s1/shells') { if (m === 'POST') { w.__shellPosts.push(JSON.parse(String(init?.body ?? '{}'))); live = true; return json(shell, 201) } return json(live ? [shell] : []) }
    if (p === '/api/claude-code/sessions/s1/shells/sh1' && m === 'DELETE') { w.__shellDeletes.push('sh1'); return json({ ok: true }) }
    if (p === '/api/claude-code/sessions/s1/shells/sh1/term') return json({ text: '/repo/wt\r\n$ ', next: 12, reset: false, source: 'pty' })
    if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Mac', cwd: '/repo/wt', editors: [], live: false, forge: 'github', folderGone: false, branch: 'main', changes: { add: 0, del: 0, files: 0, base: 'origin/main' } })
    if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [] })
    if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
    if (p === '/api/claude-code/sessions/s1/branches') return json({ current: 'main', branches: ['main'] })
    if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
    if (p === '/api/claude-code/sessions/s1/git') return json({ branch: 'main', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
    if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
    if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
    return orig(input, init)
  }
}, { agentId, sessionId })
