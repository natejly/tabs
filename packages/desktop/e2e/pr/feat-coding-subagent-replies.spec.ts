import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A subagent's words and result render as markdown (headings, lists, code), inline in the card and in its own tab. SHOT_DIR, when set, receives screenshots.
const SHOTS = process.env.SHOT_DIR
test.beforeEach(({}, info) => { test.skip(!info.project.name.startsWith('large'), 'the sessions panel is covered by the chat at small sizes'); info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const MD = '## Findings\n\n- first item\n- second item\n\n```ts\nconst answer = 42\n```\n'
type Ev = Record<string, unknown>
const events: Ev[] = [
  { kind: 'note', text: 'go', from: 'owner', first: true },
  { kind: 'tool_use', id: 'A', name: 'Task', input: { subagent_type: 'worker', description: 'Survey', prompt: '# Task\n\n- look around' } },
  { kind: 'text', text: '### Midway\n\n- step one\n- step two', agent: 'worker', parent: 'A' },
  { kind: 'tool_result', toolUseId: 'A', tail: MD, isError: false },
  { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 5000, subtype: 'success' },
]

test('subagent replies render as markdown inline and in the subagent tab', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, events }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const ev = events.map((e: any, i: number) => ({ seq: i + 1, at: now - (events.length - i) * 2000, ...e }))
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', branch: 'cc/survey', state: 'idle', live: false, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' } }
    const data = { sessionId: 's1', title: 'Survey', repo: 'repo', branch: 'cc/survey', state: 'idle', live: false, phase: 'no_changes', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: now - 60_000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/survey', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, events })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')

  // Inline: the default click opens the tab, so Ctrl/Cmd-click expands the card in place.
  const card = tab.getByTestId('tl-agent').first()
  await card.waitFor({ timeout: 15_000 })
  await card.locator('.tl-agent-head').click({ modifiers: ['ControlOrMeta'] })
  const inline = card.locator('.tl-agent-body')
  await expect(inline.getByTestId('tl-agent-result').locator('h2')).toContainText('Findings')
  await expect(inline.getByTestId('tl-agent-result').locator('li')).toHaveCount(2)
  await expect(inline.getByTestId('tl-agent-result').locator('pre')).toContainText('const answer = 42')
  await expect(inline.getByTestId('tl-reply').locator('h3')).toContainText('Midway')
  await expect(inline.getByTestId('tl-reply').locator('li')).toHaveCount(2)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inline-${info.project.name}.png` })

  // Its own tab.
  await card.locator('.tl-agent-head').click()
  const sub = page.getByTestId('code-view-subagent')
  await expect(sub.getByTestId('subagent-result').locator('h2')).toContainText('Findings')
  await expect(sub.getByTestId('subagent-result').locator('li')).toHaveCount(2)
  await expect(sub.getByTestId('subagent-result').locator('pre')).toContainText('const answer = 42')
  await expect(sub.getByTestId('tl-reply').locator('h3')).toContainText('Midway')
  await expect(sub.locator('.tl-subtab-prompt h1')).toContainText('Task')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tab-${info.project.name}.png` })
})
