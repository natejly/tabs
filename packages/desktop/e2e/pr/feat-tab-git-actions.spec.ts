import { expect, test } from '../fixtures'
import { showChat } from '../stage'

// The git split button in the coding tab header, against a STUBBED server (nothing real is committed, pushed or opened).
// SHOT_PHASE=before stubs the git route as missing (a server without it: the header as it was); after is the default. Run with BOATHOUSE_NO_FOCUS=1.
const PHASE = process.env.SHOT_PHASE ?? 'after'
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/tab-git'
const FILES = [{ path: 'src/greeting.ts', status: 'M', secret: false }, { path: 'src/greeting.test.ts', status: '?', secret: false }, { path: 'README.md', status: 'D', secret: false }, { path: '.env', status: '?', secret: true }]

async function boot(page: any, env: any, o: { start?: 'commit' | 'behind'; working?: boolean; hooks?: boolean }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o, FILES, missing }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const w = window as any
    w.__calls = []
    const forge = { kind: 'github', label: 'GitHub', noun: 'pull request' }
    const base = { branch: 'cc/add-greeting-helper', base: 'main', forge, dirty: true, changed: FILES, changedCount: 4, working: !!o.working, hooks: !!o.hooks, upstream: false, ahead: 0, behind: 0, pushed: false }
    const bot: string | undefined = undefined
    const views: Record<string, any> = {
      commit: { ...base, can: { push: bot ?? 'Nothing to push: no commits on this branch yet.', pr: bot ?? 'Push the branch first.', ...(bot ? { commit: bot } : {}) }, next: bot ? null : 'commit' },
      push: { ...base, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, ahead: 2, can: { pr: 'Push the branch first.' }, next: 'push' },
      pr: { ...base, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: true, pushed: true, can: { commit: 'Nothing to commit.', push: 'Nothing to push: origin has everything committed.' }, next: 'pr' },
      view: { ...base, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: true, pushed: true, pr: { url: 'https://github.com/o/r/pull/9', number: 9, state: 'open', draft: false, checks: 'pending', verifiedAt: now }, can: { commit: 'Nothing to commit.', push: 'Nothing to push: origin has everything committed.', pr: 'Pull request #9 is already open.' }, next: 'view' },
      behind: { ...base, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: true, ahead: 1, behind: 2, can: { commit: 'Nothing to commit.', push: 'Behind origin/cc/add-greeting-helper by 2 commits. Pull or rebase first.', pr: 'Push the branch first.' }, next: null },
    }
    w.__at = o.start ?? 'commit'
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state: 'running', live: true, step: 'Running tests', files: ['src/greeting.ts'], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200000, startedAt: now - 200000, result: { at: now, base: 'origin/main' } })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 1, costUsd: 0.42, turns: 2, startedAt: now - 200000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname, m = (init?.method ?? 'GET').toUpperCase()
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'g-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json([{ seq: 1, at: now - 1000, kind: 'text', text: 'Added the greeting helper and a test.' }].filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) {
        if (missing) return json({ error: 'not found' }, 404)
        const a = p.replace('/api/claude-code/sessions/s1/git', '') || '/'
        if (m === 'GET') return json(views[w.__at])
        w.__calls.push(`${m} ${a}${init?.body ? ' ' + init.body : ''}`)
        await new Promise((r) => setTimeout(r, 300))
        if (a === '/message') return json({ message: 'Add greeting helper with a default name\n\nCovers it with a test.', generated: true })
        if (a === '/commit' && !JSON.parse(init.body).paths.length) return json({ error: 'no files' }, 409)
        if (a === '/commit') { w.__at = 'push'; return json({ ok: true, line: 'Owner committed 3f9a1c2 "Add greeting helper with a default name" on cc/add-greeting-helper. Measured: 2 commits ahead of origin/main, 3 files changed (+9 -4), not pushed, working tree clean' }) }
        if (a === '/push') { w.__at = 'pr'; return json({ ok: true, line: 'Owner pushed cc/add-greeting-helper to origin. Measured: 2 commits ahead of origin/main, pushed, working tree clean' }) }
        if (a === '/pr') { w.__at = 'view'; return json({ ok: true, line: 'Owner opened pull request #9. PR: https://github.com/o/r/pull/9 · open · checks pending' }) }
      }
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o, FILES, missing: PHASE === 'before' })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await showChat(page)
  await page.locator('.wg').filter({ hasText: 'Add greeting helper' }).getByRole('button', { name: 'Open', exact: true }).click()
  return page.getByTestId('code-session')
}
const shot = (page: any, name: string, info: any) => page.screenshot({ path: `${SHOTS}/${PHASE}-${name}-${info.project.name}.png` })
const calls = (page: any): Promise<string[]> => page.evaluate(() => (window as any).__calls)

test.beforeEach(({}, info) => { test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only') })

test('commit, push, open PR in turn: each press is the approval (no card), the button follows the state, merge is nowhere', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, {})
  await expect(tab.getByRole('heading').or(tab.locator('.ct-title'))).toBeVisible({ timeout: 15_000 })
  if (PHASE === 'before') { await expect(tab.getByTestId('git-actions')).toHaveCount(0); await page.waitForTimeout(500); return shot(page, 'header', info) }
  const git = tab.getByTestId('git-actions')
  await expect(git).toHaveAttribute('data-next', 'commit')
  await expect(git.getByRole('button', { name: 'Commit', exact: true })).toBeEnabled()
  await shot(page, '1-commit', info)
  await git.getByRole('button', { name: 'More git actions' }).click()
  await expect(page.getByRole('menuitem', { name: /^Push/ })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: /^Push/ })).toContainText('Nothing to push')
  await expect(page.getByRole('menuitem', { name: /^Open PR/ })).toContainText('Push the branch first')
  await shot(page, '2-menu', info)
  await page.keyboard.press('Escape')
  await git.getByRole('button', { name: 'Commit', exact: true }).click()
  const dlg = page.getByRole('dialog')
  expect(await calls(page)).toEqual([]) // opening the dialog sent nothing: no model call until the owner asks
  await expect(dlg).toContainText('Commit the ticked files on cc/add-greeting-helper')
  await expect(dlg.getByRole('alert')).toContainText('.env')
  await expect(dlg.getByRole('checkbox', { name: /\.env/ })).not.toBeChecked()
  await expect(dlg.getByRole('checkbox', { name: /src\/greeting\.ts/ })).toBeChecked()
  await dlg.getByRole('button', { name: 'Suggest message' }).click()
  await expect(dlg.getByLabel('Commit message')).toHaveValue(/Add greeting helper with a default name/)
  await dlg.getByLabel('Commit message').fill('Add greeting helper\n\nowner edit')
  await page.waitForTimeout(300)
  await shot(page, '3-commit-dialog', info)
  await dlg.getByRole('button', { name: /^Commit 3 files/ }).click()
  await expect(dlg).toHaveCount(0)
  await expect(git).toHaveAttribute('data-next', 'push')
  await expect(page.getByText(/committed 3f9a1c2/)).toBeVisible()
  await shot(page, '4-push', info)
  await git.getByRole('button', { name: 'Push', exact: true }).click()
  await expect(git.getByText('Pushing…')).toBeVisible()
  await shot(page, '5-pushing', info)
  await expect(git).toHaveAttribute('data-next', 'pr')
  await git.getByRole('button', { name: 'Open PR', exact: true }).click()
  await expect(page.getByRole('dialog').getByLabel('Title')).toHaveValue('Add greeting helper')
  await shot(page, '6-pr-dialog', info)
  await page.getByRole('dialog').getByRole('button', { name: 'Open PR', exact: true }).click()
  await expect(git).toHaveAttribute('data-next', 'view')
  await expect(git.getByRole('button', { name: 'View PR' })).toBeEnabled()
  await expect(git).toContainText('#9 open')
  await page.waitForTimeout(400)
  await shot(page, '7-view-pr', info)
  const c = await calls(page)
  expect(c.map((x) => x.split(' ').slice(0, 2).join(' '))).toEqual(['POST /message', 'POST /commit', 'POST /push', 'POST /pr'])
  expect(c[1]).toContain('owner edit')
  expect(JSON.parse(c[1]!.replace('POST /commit ', '')).paths).toEqual(['src/greeting.ts', 'src/greeting.test.ts', 'README.md']) // the unticked secret stays out
  expect(c.join('\n')).not.toMatch(/merge/i)
  await expect(page.locator('.approval, [data-testid="approval"]')).toHaveCount(0) // no card
  await expect(git.getByRole('button', { name: /merge/i })).toHaveCount(0)
})

test('mid-turn: Commit stays disabled until the owner confirms committing anyway', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, { working: true })
  if (PHASE === 'before') return
  const git = tab.getByTestId('git-actions')
  await git.getByRole('button', { name: 'Commit', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Commit message').fill('wip')
  await expect(dlg).toContainText('The session is still working')
  await expect(dlg.getByRole('button', { name: /^Commit \d+ file/ })).toBeDisabled()
  await shot(page, 'working-dialog', info)
  await dlg.getByRole('checkbox', { name: 'Commit anyway' }).check()
  await expect(dlg.getByRole('button', { name: /^Commit \d+ file/ })).toBeEnabled()
})

test('behind origin: Push is disabled and says to pull or rebase first; ahead and behind are shown', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, { start: 'behind' })
  if (PHASE === 'before') return
  const git = tab.getByTestId('git-actions')
  await expect(git).toContainText('↑1 ↓2', { timeout: 15_000 })
  await git.getByRole('button', { name: 'More git actions' }).click()
  await expect(page.getByRole('menuitem', { name: /^Push/ })).toContainText('Behind origin/cc/add-greeting-helper by 2 commits')
  await shot(page, 'behind-menu', info)
})

test('repo hooks on: the commit dialog shows the hooks warning in an alert, visible without scrolling', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const tab = await boot(page, env, { hooks: true })
  if (PHASE === 'before') return
  await tab.getByTestId('git-actions').getByRole('button', { name: 'Commit', exact: true }).click()
  const dlg = page.getByRole('dialog')
  const warn = dlg.getByRole('alert').filter({ hasText: 'Repo hooks will run, including any the agent wrote' })
  await expect(warn).toBeVisible()
  await expect(warn).toBeInViewport({ ratio: 1 })
  await page.waitForTimeout(400) // the dialog's open transition
  await shot(page, 'hooks-dialog', info)
})
