import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'

// The coding session tab. Sessions, events, control routes, approvals and diff are STUBBED at fetch (no real agent CLI); the take/give/send routes
// belong to the server PR and may 404 on a real server, so the stub answers them here.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/code-tab'

async function load(page: Page, env: { throwaway: string; url: string; token: string }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId }) => {
    const w = window as any
    w.__st = { holder: 'bot', waiting: true, resolved: [], sent: [] }
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = () => ({
      id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4', branch: 'cc/add-greeting', sdkSessionId: 'sdk-1',
      state: w.__st.waiting ? 'waiting' : 'running', live: true, step: 'Editing', files: ['src/hello.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 60_000, startedAt: now - 60_000,
      control: w.__st.holder === 'owner' ? { holder: 'owner', since: now } : undefined, result: { at: now, base: 'origin/main' },
      ...(w.__st.waiting ? { waiting: { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', detail: 'pnpm test', canAlways: true } } : {}),
    })
    const events = [
      { seq: 1, at: now, kind: 'text', text: 'I will add a greeting helper.' },
      { seq: 2, at: now, kind: 'tool_use', id: 'u1', name: 'Edit', input: { file_path: 'src/hello.ts' } },
      { seq: 3, at: now, kind: 'tool_result', toolUseId: 'u1', tail: '', isError: false },
      { seq: 4, at: now, kind: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'pnpm test --filter greeting' } },
      { seq: 5, at: now, kind: 'tool_result', toolUseId: 'u2', tail: 'exit 1', isError: true },
    ]
    const pending = () => [{ approvalId: 'a1', agentId, botId: agentId, toolName: 'claude_code.Bash', surface: 'box_shell', title: 'Claude Code: Bash', summary: 'Run pnpm test', createdAt: now, href: '', inline: false, actionHash: 'a'.repeat(64) }]
    const data = { sessionId: 's1', title: 'Add greeting', repo: 'repo', branch: 'cc/add-greeting', state: 'waiting', live: true, phase: 'needs_you', waiting: { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', detail: 'pnpm test', canAlways: true }, files: [], filesCount: 0, costUsd: 0.42, turns: 2, startedAt: now - 60_000 }
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'ct-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/config') return json({ repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true })
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(events.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/take') { w.__st.holder = 'owner'; return json({ control: { holder: 'owner', since: Date.now() } }) }
      if (p === '/api/claude-code/sessions/s1/give') { w.__st.holder = 'bot'; return json({ control: { holder: 'bot', botId: agentId, since: Date.now() } }) }
      if (p === '/api/claude-code/sessions/s1/send') { w.__st.sent.push(JSON.parse(String(init?.body ?? '{}'))); return json({ ok: true, queued: true }) }
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: [{ path: 'src/hello.ts', status: 'M', patch: '@@ -1 +1,2 @@\n-a\n+b\n+export const greet = () => "hi"\n' }] })
      if (p === '/api/claude-code/sessions/s1/term') return json({ text: '', next: 0, reset: false, source: 'log' })
      if (p === '/api/approvals' && (!init?.method || init.method === 'GET')) return json(w.__st.waiting ? pending() : [])
      if (p === '/api/approvals/a1/resolve') { w.__st.resolved.push(JSON.parse(String(init?.body ?? '{}'))); w.__st.waiting = false; return json({ ok: true }) }
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.locator('.wg').filter({ hasText: 'Add greeting' }).getByRole('button', { name: 'Open', exact: true }).click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  return tab
}

test('coding tab: transcript, inline approval, driving switch, diff split, no horizontal overflow', async ({ page, env }, info) => {
  const tab = await load(page, env)
  const st = () => page.evaluate(() => (window as any).__st)
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${info.project.name}.png` })

  // header + transcript
  await expect(tab.locator('.ct-title')).toHaveText('Add greeting')
  await expect(tab).toContainText('Claude Code')
  await expect(tab).toContainText('claude-sonnet-4')
  await expect(tab).toContainText('cc/add-greeting')
  await expect(tab).toContainText('$0.42')
  await expect(tab.locator('.ct-text')).toContainText('I will add a greeting helper.')
  await expect(tab.locator('.ct-tool')).toHaveCount(2)
  await expect(tab.locator('.ct-tool.error')).toContainText('pnpm test --filter greeting')
  await expect(tab.locator('.ct-tool').first().locator('summary')).toHaveCount(0) // an edit with no output has no body to repeat the path
  await tab.locator('.ct-tool.error summary').click()
  await expect(tab.locator('.ct-tool.error .ct-tail')).toHaveText('exit 1')
  // one actions row: Stop and the hide toggle sit on the same line as Diff
  const ys = await Promise.all(['Diff', 'Stop', 'Hide tool calls'].map(async (n) => (await tab.getByRole('button', { name: n, exact: true }).boundingBox())!.y))
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(4)
  // the chat card and the tab read the same state
  await expect(page.locator('.wg').filter({ hasText: 'Add greeting' }).locator('.wg-chip')).toHaveText('Needs you')
  await expect(tab.getByTestId('ct-needs')).toContainText('Needs you')

  // bot holds control: Take over offered, composer cannot send
  await expect(tab.getByTestId('ct-control')).toContainText('is driving')
  await expect(tab.getByLabel('Message to the session')).toBeDisabled()
  await expect(tab.getByLabel('Message to the session')).toHaveAttribute('placeholder', /is driving\. Take over to message it\./)
  await expect(tab.getByRole('button', { name: 'Take over' })).toHaveCount(1) // the header switch is the only control
  await expect(tab.getByTestId('ct-needs')).toBeVisible()

  // inline approval answers the same approvalId
  const card = tab.locator('.approval.pending')
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: 'Details' })).toHaveCount(0) // the command is already the summary: nothing to disclose
  await shot('needs-you')
  await card.getByRole('button', { name: /^Approve/ }).click()
  await expect.poll(async () => (await st()).resolved.length).toBe(1)
  await expect(tab.getByTestId('ct-needs')).toHaveCount(0)

  // hide tool calls
  await tab.getByRole('button', { name: 'Hide tool calls' }).click()
  await expect(tab.locator('.ct-tool')).toHaveCount(0)
  await expect(tab.locator('.ct-folded')).toContainText('2 tool calls hidden')
  await tab.getByRole('button', { name: 'Hide tool calls' }).click()

  // take over, then send (queued) and hand back
  await tab.getByTestId('ct-control').getByRole('button', { name: 'Take over' }).click()
  await expect(tab.getByTestId('ct-control')).toContainText("You're driving")
  await expect(tab.getByRole('button', { name: /^Hand to / })).toBeVisible()
  const box = tab.getByLabel('Message to the session')
  await expect(box).toBeEnabled()
  await box.fill('also add a test')
  await tab.getByRole('button', { name: 'Queue' }).click()
  await expect.poll(async () => (await st()).sent).toEqual([{ text: 'also add a test' }])
  await expect(tab.getByTestId('ct-queue')).toHaveText('1 queued')
  await shot('you-driving')

  // diff opens through the Stage split, beside the transcript
  await tab.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(page.getByTestId('code-view-diff')).toContainText('src/hello.ts')
  await expect(tab).toBeVisible() // both on show
  await shot('diff-split')

  // hand back
  await tab.getByRole('button', { name: /^Hand to / }).click()
  await expect(tab.getByTestId('ct-control')).toContainText('is driving')

  // no horizontal overflow, also when squeezed to 320px
  const overflow = () => tab.evaluate((el) => { const bad: string[] = []; el.querySelectorAll('*').forEach((n) => { const e = n as HTMLElement; if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth > 0) bad.push(`${e.className}:${e.scrollWidth}>${e.clientWidth}`) }); return { root: el.scrollWidth - el.clientWidth, bad } })
  expect((await overflow()).root).toBeLessThanOrEqual(0)
  await tab.evaluate((el) => { el.style.width = '320px'; el.style.flex = 'none' })
  const o = await overflow()
  expect(o.root).toBeLessThanOrEqual(0)
  expect(o.bad).toEqual([])
  await shot('narrow')
})
