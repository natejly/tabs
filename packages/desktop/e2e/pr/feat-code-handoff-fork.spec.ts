import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// Continue on… and Fork from the coding tab, in a STUBBED session: the menu, the dialog (onboarded engines only, a model select, no free typing), the turn-row fork and the links.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/feat-code-handoff-fork'

async function boot(page: any, env: any, o: { continuedOn?: boolean } = {}) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    ;(window as any).__calls = []
    const ev = [
      { kind: 'text', text: 'I will add a greeting helper.' },
      { kind: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/greeting.ts' } },
      { kind: 'tool_result', toolUseId: 'e1', tail: '', isError: false },
      { kind: 'result', costUsd: 0.42, turns: 1, durationMs: 9000, subtype: 'success' },
      { kind: 'text', text: 'Second turn: added the test.' },
      { kind: 'result', costUsd: 0.5, turns: 2, durationMs: 9000, subtype: 'success' },
    ].map((e: any, i: number) => ({ seq: i + 1, at: now - (100 - i) * 1000, ...e }))
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, files: ['src/greeting.ts'], costUsd: 0.5, turns: 2, createdAt: now - 100_000, startedAt: now - 100_000, result: { at: now, base: 'origin/main' } }
    const s1 = { ...base, id: 's1', title: 'Add greeting helper', branch: 'cc/greeting', state: 'idle', live: true, ...(o.continuedOn ? { continuedOn: { sessionId: 's2', engine: 'codex', title: 'Add greeting helper', at: now } } : {}) }
    const s2 = { ...base, id: 's2', title: 'Add greeting helper', branch: 'cc/greeting', engine: 'codex', model: 'gpt-5.5', state: 'running', live: true, continuedFrom: { sessionId: 's1', engine: 'claude-code', title: 'Add greeting helper', at: now } }
    const data = (s: any) => ({ sessionId: s.id, title: s.title, repo: 'repo', branch: s.branch, state: s.state, live: true, phase: 'running', files: [], filesCount: 1, costUsd: 0.5, turns: 2, startedAt: now })
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      const call = (name: string) => (window as any).__calls.push({ name, body: init?.body ? JSON.parse(init.body) : null })
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 't-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Add greeting helper', data: data(s1) } }], cursor: 1 })
      if (p === '/api/claude-code/sessions') return json([s1, s2])
      if (p === '/api/claude-code/sessions/s1') return json(s1)
      if (p === '/api/claude-code/sessions/s2') return json(s2)
      if (/\/sessions\/s[12]\/events$/.test(p)) return json(p.includes('/s1/') ? ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)) : [])
      if (p === '/api/claude-code/sessions/s1/checkpoints') return json({ turns: [{ turn: 1, at: now }, { turn: 2, at: now }], latest: 2, redo: null })
      if (p === '/api/claude-code/sessions/s2/checkpoints') return json({ turns: [], latest: null, redo: null })
      if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'opus', label: 'Opus' }], enforcesAsk: true }, { id: 'codex', label: 'Codex', models: [{ id: 'gpt-5.5', label: 'GPT 5.5' }], enforcesAsk: true }, { id: 'acp', label: 'Other agent', models: [{ id: 'gemini', label: 'Gemini' }], enforcesAsk: false }] })
      if (p === '/api/claude-code/sessions/s1/continue') { call('continue'); return json({ sessionId: 's2', session: s2 }) }
      if (p === '/api/claude-code/sessions/s1/fork') { call('fork'); return json({ sessionId: 's2', session: s2 }) }
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: 'Add greeting helper' })
  await card.getByRole('button', { name: 'Open', exact: true }).click()
  return page.getByTestId('code-session')
}
const calls = (page: any) => page.evaluate(() => (window as any).__calls)

test('Handoff menu: Continue on… lists only onboarded engines, a model select, the agent-decides note; it posts and opens the new session', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env)
  await expect(tab.locator('.ct-scroll')).toContainText('Second turn', { timeout: 15_000 })
  await tab.getByRole('button', { name: 'Handoff' }).click()
  await expect(page.getByRole('menuitem', { name: /Fork from here/ })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/menu-${info.project.name}.png` })
  await page.getByRole('menuitem', { name: /Continue on…/ }).click()
  const dlg = page.getByTestId('ct-continue')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByRole('combobox', { name: 'Engine' })).toContainText('Codex') // first engine other than the session's own
  await dlg.getByRole('combobox', { name: 'Engine' }).click()
  await expect(page.getByRole('option')).toHaveText(['Claude Code', 'Codex', 'Other agent']) // only the engines the server listed
  await page.getByRole('option', { name: 'Other agent' }).click()
  await expect(page.getByTestId('ct-ho-decides')).toContainText('decides what it asks')
  await page.screenshot({ path: `${SHOTS}/dialog-decides-${info.project.name}.png` })
  await dlg.getByRole('combobox', { name: 'Engine' }).click()
  await page.getByRole('option', { name: 'Codex' }).click()
  await expect(dlg.getByRole('combobox', { name: 'Model' })).toContainText('Engine default')
  await dlg.getByRole('combobox', { name: 'Model' }).click()
  await page.getByRole('option', { name: 'GPT 5.5' }).click()
  await dlg.getByLabel('First message').fill('Add the tests too')
  await page.screenshot({ path: `${SHOTS}/dialog-${info.project.name}.png` })
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect.poll(() => calls(page)).toEqual([{ name: 'continue', body: { engine: 'codex', model: 'gpt-5.5', prompt: 'Add the tests too' } }])
  await expect(page.getByTestId('ct-links').filter({ hasText: 'Continued from Claude Code' })).toBeVisible({ timeout: 10_000 }) // the new session's tab, linking back
  await page.screenshot({ path: `${SHOTS}/new-session-${info.project.name}.png` })
})

test('Fork from here and Fork from this turn post to the fork route; an already-continued session links forward and cannot be continued again', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, { continuedOn: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Second turn', { timeout: 15_000 })
  await expect(tab.getByTestId('ct-links')).toContainText('Continued on Codex →')
  await expect(tab.getByTestId('ct-continued')).toBeVisible() // no composer on a continued session: it cannot be resumed next to the new one
  await expect(tab.getByTestId('ct-composer')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/links-${info.project.name}.png` })
  await tab.getByRole('button', { name: 'Handoff' }).click()
  await expect(page.getByRole('menuitem', { name: /Continue on…/ })).toBeDisabled()
  await page.getByRole('menuitem', { name: /Fork from here/ }).click()
  await expect.poll(() => calls(page)).toEqual([{ name: 'fork', body: {} }])
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: 'Add greeting helper' })
  await card.getByRole('button', { name: 'Open', exact: true }).click()
  const t2 = page.getByTestId('code-session').first()
  const first = t2.locator('.ct-divider').first()
  await first.hover()
  await t2.getByRole('button', { name: 'Fork from this turn' }).first().click()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual({ name: 'fork', body: { turn: 1 } })
})
