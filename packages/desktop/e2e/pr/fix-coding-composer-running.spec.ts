import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A running coding session's composer bar: compact round stop + send (no Steer / Queue text buttons), the model chip never a stub, one row at 1040px and 600px.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/composer-run'

const stubRunning = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const state = 'running', running = true
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-4-5', effort: 'high', branch: 'survey-map-app-with-a-long-branch-name', state, live: true, step: 'Running grep', phase: running ? 'running' : 'no_changes', files: [], costUsd: 0.34, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, ...(running ? { startedAt: now - 20_000 } : {}) }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state, live: true, phase: session.phase, files: [], filesCount: 0, costUsd: 0.34, turns: 2, startedAt: now - 200_000 }
  const w = window as unknown as { __modelPosts: unknown[] }
  w.__modelPosts = []
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json(u.searchParams.get('after') === '0' ? [{ seq: 1, at: now - 5000, kind: 'text', text: 'Looking at the scheduler now.' }] : [])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }] }] })
    if (p === '/api/claude-code/sessions/s1/model') { w.__modelPosts.push(JSON.parse(String(init?.body ?? '{}'))); return json({ applied: 'now' }) }
    if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }], live: false, forge: 'github', folderGone: false, branch: session.branch, changes: { add: 31, del: 32, files: 2, base: 'origin/main' } })
    if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: [{ port: 24289, pid: 100, process: 'python3.13' }] })
    if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [] })
    if (p === '/api/claude-code/sessions/s1/branches') return json({ current: session.branch, branches: ['main', session.branch] })
    if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
    if (p === '/api/claude-code/sessions/s1/shells') return json([])
    if (p === '/api/claude-code/sessions/s1/git') return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
    if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [] })
    if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [], latest: null, redo: null, none: 'No checkpoints.' })
    return orig(input, init)
  }
}, { agentId, sessionId })


test('running session: round stop and send, readable model chip, one row at 1040px and 600px', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stubRunning(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  const comp = tab.locator('.ct-composer')
  const bar = comp.locator('.ct-bar')
  await expect(bar.getByTestId('ct-stop')).toBeVisible()
  await expect(bar.getByRole('button', { name: /^Queue/ })).toHaveCount(0) // empty box while running: Stop takes the send button's place
  await comp.getByRole('textbox').fill('next')
  await expect(bar.locator('.ct-send')).toBeVisible()
  await expect(bar.getByTestId('ct-stop')).toHaveCount(0)
  await comp.getByRole('textbox').fill('')
  await expect(bar.getByTestId('ct-stop')).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Steer', exact: true })).toHaveCount(0)
  await expect(bar.getByText('Steer', { exact: true })).toHaveCount(0)
  await expect(bar.getByText('Queue', { exact: true })).toHaveCount(0)
  await expect(bar.getByText('Stop', { exact: true })).toHaveCount(0)
  for (const w of [1040, 600]) {
    await comp.evaluate((e, w) => { (e as HTMLElement).style.width = `${w}px`; (e as HTMLElement).style.maxWidth = 'none' }, w)
    const chip = bar.getByTestId('ct-model')
    await expect(chip).toContainText('Opus')
    const shown = await chip.evaluate((e) => { const t = e.querySelector('.truncate')!; return t.scrollWidth <= t.clientWidth + 1 })
    expect(shown, `model name untruncated at ${w}`).toBe(true)
    const [cb, ...kids] = await Promise.all([bar.boundingBox(), ...(await bar.locator(':scope > *').all()).filter(async () => true).map((k) => k.boundingBox())])
    const rows = new Set(kids.filter((k) => k && k.width > 0).map((k) => Math.round(k!.y + k!.height / 2)))
    expect(rows.size, `one row at ${w}`).toBe(1)
    expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `no overflow at ${w}`).toBe(true)
    for (const k of kids) if (k && k.width > 0) expect(k.x + k.width).toBeLessThanOrEqual(cb!.x + cb!.width + 1)
    await comp.screenshot({ path: `${SHOTS}/running-${w}.png` })
  }
})
