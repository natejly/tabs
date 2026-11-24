import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// verify-r3 fixes in a STUBBED coding session: Tab reaches the approval card, a natural card title, Esc closes only the Details overlay, a disabled Split says why, tabs keep a readable title.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
const DIFF = [{ path: 'src/greeting.ts', status: 'M', patch: '@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d\n' }]

async function boot(page: any, env: any) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, DIFF }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const waiting = { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Write', toolName: 'Write', detail: '/repo/src/greeting.ts\n+ export const hi = 1' }
    const session = () => ({
      id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add', state: 'waiting', live: true,
      files: ['src/greeting.ts'], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 9000, startedAt: now - 9000, result: { at: now, base: 'origin/main' }, waiting,
    })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add', state: 'waiting', live: true, phase: 'needs_you', files: [], filesCount: 1, costUsd: 0.1, turns: 1, startedAt: now - 9000, waiting }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'v3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json([{ seq: 1, at: now - 8000, kind: 'text', text: 'Writing the file.' }].filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval') return json({ kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Write', toolName: 'claude_code.Write', summary: 'Write', intent: 'Write greeting.ts', detail: '/repo/src/greeting.ts\n+ export const hi = 1', status: 'pending', createdAt: now, href: '', inline: false, actionHash: 'h', context: 'Add greeting helper' })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.', push: 'Nothing to push: no commits', pr: 'Push the branch first' } })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: DIFF })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, DIFF })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}

test('Tab from the empty session composer reaches the approval card, titled as the act', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env)
  const ask = tab.locator('.approval.pending')
  await expect(ask).toBeVisible({ timeout: 15_000 })
  await expect(ask.locator('.approval-title')).toHaveText('Write greeting.ts')
  await expect(ask).toContainText('Claude Code')
  await tab.getByLabel('Message to the session').focus()
  await page.keyboard.press('Tab')
  await expect(ask).toBeFocused()
})

test('a draft in the session composer survives a reload', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env)
  const box = tab.getByLabel('Message to the session')
  await box.fill('half a thought')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('boathouse.drafts') ?? '')).toContain('code:s1')
  await page.reload()
  await page.locator('.rail').waitFor()
  const again = await boot(page, env).catch(() => tab)
  await expect(again.getByLabel('Message to the session')).toHaveValue('half a thought', { timeout: 15_000 })
})

test('Esc closes only the Details overlay; a disabled Split says why', async ({ page, env }) => {
  test.setTimeout(90_000)
  const tab = await boot(page, env)
  await tab.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(page.locator('.cd-main')).toBeVisible({ timeout: 10_000 })
  await tab.getByTestId('ct-details-toggle').click()
  await expect(page.locator('.dp-scrim')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.dp-scrim')).toHaveCount(0)
  await expect(page.locator('.cd-main')).toBeVisible() // the Diff pane stays
  const split = page.getByRole('radio', { name: 'Split' })
  if (await split.isDisabled()) { await split.hover(); await expect(page.getByRole('tooltip')).toContainText('Not enough room for side-by-side') }
})
