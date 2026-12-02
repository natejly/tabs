import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// ⌘J in a coding tab toggles a terminal docked under it: an owner shell in the session's folder (the server resolves it; the client sends no path), alive while hidden, focus follows the dock.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/cmdj'

const stub = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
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

test('⌘J opens a terminal dock for the session folder, hides it, and does nothing outside a coding tab', async ({ page, env }) => {
  test.setTimeout(120_000)
  info_allow(test)
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const posts = () => page.evaluate(() => (window as unknown as { __shellPosts: unknown[] }).__shellPosts)
  const dock = page.getByTestId('ct-dock')
  await expect(dock).toBeHidden()

  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  await expect(page.getByTestId('ct-dock-term').getByTestId('code-term')).toBeVisible()
  // the shell is started for the session id with no folder in the request: the server resolves the session's own cwd
  await expect.poll(async () => (await posts()).length).toBe(1)
  expect(Object.keys((await posts())[0] as object)).not.toContain('cwd')
  await expect(page.getByTestId('ct-dock-term')).toContainText('/repo/wt')
  await expect(page.locator('.ct-dock .xterm-helper-textarea')).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/dock-open.png` })

  // ⌘J works with focus inside the terminal, hides it, and the composer gets focus back
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeHidden()
  await expect(tab.locator('.ct-composer textarea')).toBeFocused()
  // showing it again reuses the shell (no second start) and deletes nothing
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  expect((await posts()).length).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { __shellDeletes: string[] }).__shellDeletes.length)).toBe(0)
  // the header button toggles too
  await page.getByTestId('ct-dock-toggle').click()
  await expect(dock).toBeHidden()

  // closing the tab kills the shell; ⌘J with no coding tab does nothing
  await page.keyboard.press('ControlOrMeta+j')
  await expect(dock).toBeVisible()
  await page.keyboard.press('ControlOrMeta+w')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shellDeletes: string[] }).__shellDeletes.length)).toBe(1)
  await expect(tab).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('ct-dock')).toHaveCount(0)
  expect((await posts()).length).toBe(1)
})

function info_allow(t: typeof test): void { t.info().annotations.push({ type: 'allow-console-error', description: 'WebSocket connection' }) }
