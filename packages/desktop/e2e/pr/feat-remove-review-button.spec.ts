import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A finished session that left changes shows the ghost Diff button in the header, never a primary "Review" button. Sessions and routes are stubbed so the state is deterministic.
async function stub(page: import('@playwright/test').Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const s1 = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'greeting-helper', costUsd: 0.3, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: ['src/greeting.ts'], title: 'Add a greeting helper', engine: 'claude-code', state: 'idle', live: false, phase: 'ready', result: { at: now, base: 'origin/main', branch: 'greeting-helper', commitsAhead: 0, filesChanged: 1, insertions: 2, deletions: 0, dirty: true } }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'rr-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json([s1])
      const m = /^\/api\/claude-code\/sessions\/s1(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[1] ?? ''
        if (rest === '') return json(s1)
        if (rest === '/events') return json([])
        if (rest === '/rewind-points') return json({ points: [] })
        if (rest === '/diff') return json({ base: 'origin/main', files: [{ path: 'src/greeting.ts', status: 'A', patch: '@@ -0,0 +1,2 @@\n+export const greet = 1\n+export const shout = 2\n' }] })
        if (rest === '/git') return json({ branch: 'greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false, forge: 'github' })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'greeting-helper', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId })
}

test('a finished session with changed files shows the Diff button and no Review button', async ({ page, env }) => {
  test.setTimeout(90_000)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  const diff = tab.getByTestId('ct-view-diff')
  await expect(diff).toBeVisible()
  await expect(diff).toHaveText('Diff')
  await expect(tab.getByTestId('ct-review')).toHaveCount(0)
  await expect(tab.locator('.ct-actions').getByRole('button', { name: 'Review', exact: true })).toHaveCount(0)
  await diff.click()
  await expect(page.getByTestId('cd-summary').first()).toContainText('1 file')
})
