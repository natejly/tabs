import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The Details panel of the coding tab: STUBBED session and routes, so the sections are deterministic; dark and light shots go to the scratchpad.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/panel-shots'
const DIFF = [{ path: 'src/greeting.ts', status: 'M', patch: '@@ -1,2 +1,2 @@\n-export const a = 1\n+export const a = 2\n' }]

test('details panel: toggles, shows its sections, opens the diff from Changes, pages the servers', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, DIFF }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Plans background work', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'plans-background-work', state: 'running', live: true, step: 'Running tests', files: ['a.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, result: { at: now, base: 'origin/main' } }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 200_000 }
    const servers = [[4000, 'Tabs Helper'], [24287, 'python3.13'], [24289, 'python3.13'], [62404, 'Tabs Helper'], [62405, 'node']].map(([port, process], i) => ({ port, pid: 100 + i, process }))
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'dp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Plans background work"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json([])
      if (p === '/api/claude-code/sessions/s1/details') return json({ machine: 'Nate’s MacBook Pro', cwd: '/repo', editors: [{ id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }, { id: 'finder', label: 'Finder' }], live: false, forge: 'github', folderGone: false, branch: 'plans-background-work', changes: { add: 31, del: 32, files: 3, base: 'origin/main' } })
      if (p === '/api/claude-code/sessions/s1/ports') return json({ ports: servers })
      if (p === '/api/claude-code/sessions/s1/lineage') return json({ items: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, agentId, title: `Earlier agent ${n}`, relation: 'Continued from' })) })
      if (p === '/api/claude-code/sessions/s1/branches') return json({ current: 'plans-background-work', branches: ['main', 'plans-background-work'] })
      if (p === '/api/claude-code/sessions/s1/scripts') return json({ pm: 'npm', pmPath: '/usr/bin/npm', scripts: [], baseKnown: true, changed: [] })
      if (p === '/api/claude-code/sessions/s1/shells') return json([])
      if (p === '/api/claude-code/sessions/s1/git') return json({ branch: 'plans-background-work', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
      if (p === '/api/claude-code/sessions/s1/diff') return json({ base: 'origin/main', files: DIFF })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, DIFF })
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true)) // the script rows are Dev mode
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  const panel = page.getByTestId('code-details')
  const wide = (await tab.locator('xpath=..').boundingBox())!.width >= 712 // the tab's own room, not the window's
  if (wide) await expect(panel).toBeVisible() // open by default where the tab has room
  else { await expect(panel).toHaveCount(0); await tab.getByTestId('ct-details-toggle').click() } // closed in a narrow one
  await expect(panel).toBeVisible()
  expect((await panel.boundingBox())!.width).toBeLessThan(300)
  await expect(page.getByTestId('ct-host')).toContainText('MacBook Pro') // the header names the computer; the panel doesn't repeat it
  await expect(page.getByTestId('dp-open-in')).toHaveCount(0) // no Open in Cursor row
  await expect(panel).not.toContainText('Open in')
  await expect(page.getByTestId('dp-add-script')).toContainText('Add project script')
  await expect(page.getByTestId('dp-branch')).toContainText('plans-background-work')
  await expect(page.getByTestId('dp-commit')).toContainText('Commit, push & PR')
  await expect(page.getByTestId('dp-changes')).toContainText('vs origin/main')
  await expect(page.getByTestId('dp-changes')).toContainText('+31')
  await expect(page.getByTestId('dp-changes')).toContainText('−32')
  await expect(panel.getByRole('heading', { name: 'Servers' })).toBeVisible()
  await expect(page.getByTestId('dp-servers').locator('li')).toHaveCount(4)
  await expect(page.getByTestId('dp-servers')).toContainText('localhost:4000')
  await expect(page.getByTestId('dp-servers')).toContainText('Agent · Tabs Helper')
  await expect(page.getByTestId('dp-lineage')).toContainText('Related sessions')
  await expect(page.getByTestId('dp-lineage')).toContainText('5')
  await expect(panel.getByText('Show 1 more')).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${SHOTS}/details-${info.project.name}.png` })

  await panel.getByText('Show 1 more').click()
  await expect(page.getByTestId('dp-servers').locator('li')).toHaveCount(5)
  await expect(panel.getByText('Show less')).toBeVisible()
  await page.getByTestId('dp-branch').click() // the branch menu lists the local branches
  await expect(page.getByRole('menuitemcheckbox', { name: 'main' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('dp-lineage').click()
  await expect(page.getByRole('menuitem', { name: /Earlier agent 1/ })).toBeVisible()
  await page.keyboard.press('Escape')

  await tab.getByTestId('ct-details-toggle').click()
  await expect(panel).toHaveCount(0)
  await tab.getByTestId('ct-details-toggle').click()
  await expect(panel).toBeVisible()

  await page.getByTestId('dp-changes').click() // the Diff view opens beside the tab
  await expect(page.getByTestId('code-view-diff')).toContainText('src/greeting.ts', { timeout: 10_000 })
})
