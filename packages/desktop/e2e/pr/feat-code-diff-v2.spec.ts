import { expect, test } from '../fixtures'
import type { Locator, Page } from '@playwright/test'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// Diff v2: Branch / Turn / Commits modes and Undo turn. Sessions and every claude-code route are STUBBED at fetch (fake sessions, no git, no real agent).
// Electron file:// fetches are not seen by page.route, so the stub is an init script driven by localStorage (inert unless a test sets it).
const NOW = () => Date.now()
const modP = (f: string, add: string, del: string) => `diff --git a/${f} b/${f}\nindex 1..2 100644\n--- a/${f}\n+++ b/${f}\n@@ -1,2 +1,2 @@\n-${del}\n+${add}\n keep\n`
const addP = (f: string, lines: string[]) => `diff --git a/${f} b/${f}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${f}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`
const delP = (f: string, lines: string[]) => `diff --git a/${f} b/${f}\ndeleted file mode 100644\nindex 1111111..0000000\n--- a/${f}\n+++ /dev/null\n@@ -1,${lines.length} +0,0 @@\n${lines.map((l) => `-${l}`).join('\n')}\n`
const B = { path: 'src/b.ts', status: 'A', patch: addP('src/b.ts', ['export const b = 1', 'export const c = 2']) }
const C = { path: 'src/c.ts', status: 'D', patch: delP('src/c.ts', ['export const old = 1', 'export const gone = 2']) }
const BRANCH = { base: 'origin/main', files: [{ path: 'src/a.ts', status: 'M', patch: modP('src/a.ts', 'const a = 3', 'const a = 1') }, B, C] }
const TURNS: Record<number, unknown> = {
  1: { base: 'Turn 1', files: [{ path: 'src/a.ts', status: 'M', patch: modP('src/a.ts', 'const a = 2', 'const a = 1') }] },
  2: { base: 'Turn 2', files: [B, C] },
}
const COMMITS = [{ sha: 'bbbbbbb1111111', at: '2026-11-18T10:00:00Z', subject: 'Add b and drop c' }, { sha: 'aaaaaaa2222222', at: '2026-11-18T09:00:00Z', subject: 'Bump a' }]
const COMMIT_DIFF: Record<string, unknown> = { bbbbbbb1111111: { base: 'bbbbbbb', files: [B] }, aaaaaaa2222222: { base: 'aaaaaaa', files: [{ path: 'src/a.ts', status: 'M', patch: modP('src/a.ts', 'const a = 3', 'const a = 1') }] } }
const PLAN = { restore: ['src/c.ts'], remove: ['src/b.ts'], skipped: [{ path: '.env', reason: 'ignored by .gitignore: left alone' }], conflicts: [], notes: ["Submodule and nested repository changes aren't covered."] }
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }

const SESSION = (agentId: string) => ({
  id: 's-diff', agentId, repoId: 'r1', cwd: '/repo/.claude/worktrees/x', title: 'Page the list', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'idle', live: false, files: [], costUsd: 0.4, turns: 2,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: NOW() - 600_000,
})
const CARD = { sessionId: 's-diff', title: 'Page the list', repo: 'repo', branch: 'cc/x', state: 'idle', live: false, files: [], filesCount: 0, costUsd: 0.42, turns: 2, startedAt: NOW() - 95_000, phase: 'ready', commitsAhead: 2, filesChanged: 3, insertions: 4, deletions: 2, pushed: false, dirty: false, reviewOn: 'local', message: 'Done.', base: 'origin/main' }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ branch, turns, commits, commitDiff, config, plan }) => {
    let raw: string | null = null
    try { raw = localStorage.getItem('e2e.diffv2') } catch { /* */ }
    if (!raw) return
    const sc = JSON.parse(raw) as { agentId: string; entries: unknown[]; session: any }
    const w = window as any
    w.__undos = []
    let redo = false
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${sc.agentId}/transcript`) return json({ entries: sc.entries })
      if (path === '/api/tasks') return json([])
      if (path === '/api/inbox') return json({ items: [], unread: 0 })
      if (path === '/api/coding/terminals') return json([])
      if (path === '/api/claude-code/sessions') return json([sc.session])
      if (path === '/api/claude-code/config') return json(config)
      const m = path.match(/^\/api\/claude-code\/sessions\/s-diff\/(.+)$/)
      if (m) {
        const r = m[1]!
        if (r === 'diff') return json(branch)
        if (r === 'checkpoints') return json({ turns: [1, 2].map((turn) => ({ turn, at: Date.now() - (3 - turn) * 60_000 })), latest: 2, redo: redo ? { at: Date.now(), turn: 2 } : null })
        if (r.startsWith('undo-plan')) return json(plan)
        if (r === 'commits') return json({ commits: commits })
        let t = r.match(/^diff\/turn\/(\d+)$/)
        if (t) return turns[t[1]!] ? json(turns[t[1]!]) : json({ error: 'x', message: 'No checkpoints' }, 409)
        t = r.match(/^diff\/commit\/(\w+)$/)
        if (t) return json(commitDiff[t[1]!])
        if (r === 'undo-turn' || r === 'redo-turn') {
          const body = JSON.parse(String(init?.body ?? '{}'))
          w.__undos.push({ kind: r, ...body })
          await new Promise((res) => setTimeout(res, 200))
          redo = r === 'undo-turn'
          return json({ ...plan, conflicts: undefined })
        }
        if (r === 'term') return json({ text: '', next: 0, reset: false, source: 'log' })
      }
      if (path === '/api/claude-code/sessions/s-diff') return json(sc.session)
      return orig(input, init)
    }
  }, { branch: BRANCH, turns: TURNS, commits: COMMITS, commitDiff: COMMIT_DIFF, config: CONFIG, plan: PLAN })
})
test.afterEach(async ({ page }) => {
  await page.evaluate(() => { try { localStorage.removeItem('e2e.diffv2') } catch { /* */ } }).catch(() => {})
})

/** Wait out the dialog's fade-in so a screenshot shows its real surface, not a half-transparent frame. */
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))))
const sfx = (size: { width: number }) => (size.width < 1000 ? '-small' : '')
const snap = async (l: Locator | Page, name: string, theme: string, size: { width: number }) => { await (l as Locator).screenshot({ path: shotPath('code-diff-v2', `${name}-${theme}${sfx(size)}.png`) }) }

async function open(page: Page, env: { throwaway: string; url: string; token: string }) {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = [{
    seq: 1, updatedSeq: 1, entryId: 'diffv2', agentId: env.throwaway, sessionId, createdAt: NOW(),
    body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'done', fallback: 'Coding "Page the list"', data: CARD },
  }]
  await page.evaluate((v) => localStorage.setItem('e2e.diffv2', JSON.stringify(v)), { agentId: env.throwaway, entries, session: SESSION(env.throwaway) })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-diff"]').click()
  await page.getByTestId('code-session').getByRole('button', { name: 'Diff', exact: true }).click()
  const panel = page.locator('.stage-item[data-kind="codeview"]:not(.kept)')
  await expect(panel).toBeVisible()
  return panel
}

test('the diff switches between Branch, Turn and Commits, and Undo turn asks first', async ({ page, env, theme, size }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // routes the session tab reads that the stub does not cover
  const panel = await open(page, env)
  const diff = panel.getByLabel('Diff')
  // Branch is the default and is unchanged.
  await expect(diff.getByTestId('cd-summary')).toHaveAttribute('title', /^3 files.* against origin\/main$/) // the base is in the summary's tooltip now
  await expect(panel.locator('.cd-path')).toHaveText(['src/a.ts', 'src/b.ts', 'src/c.ts'])
  await snap(panel, 'branch', theme, size)

  // Turn: newest turn first; checkpoint 0 is a baseline, not a turn.
  await panel.getByRole('radio', { name: 'Turn', exact: true }).click()
  await expect(panel.getByRole('combobox', { name: 'Turn' })).toContainText('Turn 2')
  await expect(diff.getByTestId('cd-summary')).toHaveAttribute('title', /^2 files.* against Turn 2$/) // the base is in the summary's tooltip now
  await expect(panel.locator('.cd-path')).toHaveText(['src/b.ts', 'src/c.ts'])
  await panel.getByRole('combobox', { name: 'Turn' }).click()
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.getByRole('option', { name: /Turn 1/ }).click()
  await expect(diff.getByTestId('cd-summary')).toHaveAttribute('title', /^1 file.* against Turn 1$/) // the base is in the summary's tooltip now
  await expect(panel.locator('.cd-path')).toHaveText(['src/a.ts'])
  await expect(panel.locator('.cd-line.add').first()).toContainText('const a = 2')
  await snap(panel, 'turn', theme, size)

  // Commits: the list, then one commit's own diff.
  await panel.getByRole('radio', { name: 'Commits', exact: true }).click()
  await expect(panel.getByRole('combobox', { name: 'Commit' })).toContainText('bbbbbbb')
  await expect(panel.locator('.cd-path')).toHaveText(['src/b.ts'])
  await panel.getByRole('combobox', { name: 'Commit' }).click()
  await page.getByRole('option', { name: /Bump a/ }).click()
  await expect(panel.locator('.cd-path')).toHaveText(['src/a.ts'])
  await snap(panel, 'commits', theme, size)

  // Undo turn: only the newest turn offers it; the dialog lists the exact files first; Cancel does nothing.
  await panel.getByRole('radio', { name: 'Turn', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Undo turn 1' })).toHaveCount(0)
  await panel.getByRole('combobox', { name: 'Turn' }).click()
  await page.getByRole('option', { name: /Turn 2/ }).click()
  await panel.getByRole('button', { name: 'Undo turn 2' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('src/c.ts')
  await expect(dlg).toContainText('src/b.ts')
  await expect(dlg).toContainText('.env (ignored by .gitignore: left alone)')
  await expect(dlg).toContainText('Removed (created during the turn)')
  await expect(dlg).toContainText('Put back as before the turn')
  await expect(dlg).toContainText('can be reversed with Redo')
  await expect(dlg).toContainText("aren't covered")
  await settled(page)
  await snap(page.locator('body'), 'undo-dialog', theme, size)
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  expect(await page.evaluate(() => (window as any).__undos)).toEqual([])
  await panel.getByRole('button', { name: 'Undo turn 2' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Undo turn 2' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__undos)).toEqual([{ kind: 'undo-turn', turn: 2 }])
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // After an undo, Redo replaces Undo.
  await expect(panel.getByRole('button', { name: 'Redo', exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: /Undo turn/ })).toHaveCount(0)
  await expect(panel).toContainText('Turn 2 is undone')
  await expect(panel.locator('.cd-path')).toHaveCount(0) // the undone turn's diff is not shown as current
  await snap(panel, 'redo', theme, size)
  await panel.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Redo turn 2?')
  await expect(page.getByRole('dialog')).toContainText('Put back as the turn left them')
  await settled(page)
  await snap(page.locator('body'), 'redo-dialog', theme, size)
  await page.getByRole('dialog').getByRole('button', { name: 'Redo turn 2' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__undos)).toEqual([{ kind: 'undo-turn', turn: 2 }, { kind: 'redo-turn' }])
  await expect(panel.getByRole('button', { name: 'Undo turn 2' })).toBeVisible()
})
