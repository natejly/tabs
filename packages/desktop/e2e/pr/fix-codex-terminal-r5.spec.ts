import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// Codex and Terminal fixes (round 5, real server routes): a Codex session row in the throwaway database, its repo a real git folder made here.
// Shots: CODEX_R5_SHOTS (large-dark and small-light projects).
test.use({ keys: false })
const SHOTS = process.env.CODEX_R5_SHOTS ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-results', 'screenshots', 'codex-r5')
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const auth = (env: any) => ({ authorization: `Bearer ${env.token}` })
const shot = (page: any, name: string, info: any) => { mkdirSync(SHOTS, { recursive: true }); return page.screenshot({ path: join(SHOTS, `${name}-${info.project.name}.png`) }) }

function worktree() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'codexr5-')))
  const wt = join(root, 'wt')
  mkdirSync(wt)
  execFileSync('git', ['-C', wt, 'init', '-q'])
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ name: 'demo', scripts: { dev: 'echo DEV-RUN-OK' } }))
  return { root, wt }
}

async function boot(page: any, env: any, wt: string, o: { state: 'running' | 'done'; live: boolean }) {
  const sessionId = `cx${Date.now()}`
  const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  const rec = {
    id: sessionId, agentId: env.throwaway, repoId: 'r1', cwd: wt, title: 'Codex alpha', prompt: 'p', source: 'agent', engine: 'codex', model: 'codex', branch: 'main', madeWt: '',
    state: o.state, live: o.live, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 60_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' },
  }
  db.prepare('INSERT INTO claude_code_sessions(id, agent_id, data) VALUES(?,?,?)').run(sessionId, env.throwaway, JSON.stringify(rec))
  db.close()
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  return sessionId
}

test('Details counts a live Codex session; the Terminal opens on the script just run, wraps words, and the chip says Codex', async ({ page, env }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(120_000)
  const { root, wt } = worktree()
  try {
    const sessionId = await boot(page, env, wt, { state: 'running', live: true })
    // The Bot's Details: a running session of any engine is not "Nothing running".
    const details = await openStagePanel(page, 'Details')
    await expect(details.getByText('Nothing running')).toHaveCount(0, { timeout: 20_000 })
    await expect(details.getByRole('region', { name: 'Coding sessions' })).toContainText('Codex alpha')
    await shot(page, 'bot-details-live-codex', info)

    // Rewind: the session is in the checkout, so the server says why there are no turns to rewind to.
    const pts = await (await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/rewind-points`, { headers: auth(env) })).json() as { points: unknown[]; none?: string }
    expect(pts.points).toEqual([])
    expect(pts.none).toMatch(/worktree/)

    // Open the session, then Details > Run project script > Run: the Terminal shows that run, not the Session tab.
    await openStagePanel(page, 'Computer')
    await page.getByTestId('sessions-panel').locator(`[data-session="${sessionId}"]`).click().catch(async () => { await page.locator('.top-rail [data-pin="sessions"]').click(); await page.getByTestId('sessions-panel').locator(`[data-session="${sessionId}"]`).click() })
    const tab = page.getByTestId('code-session')
    await expect(tab).toBeVisible({ timeout: 15_000 })
    await expect(tab.getByTestId('ct-model')).toContainText('Codex') // not the raw lowercase id
    await expect(tab.getByTestId('ct-model')).not.toContainText(/^codex/)
    const dp = page.getByTestId('code-details')
    if (!(await dp.count())) await tab.getByTestId('ct-details-toggle').click()
    await dp.getByTestId('dp-scripts').getByRole('button', { name: /Run project script/ }).click()
    await page.getByRole('menuitem', { name: 'dev' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Run', exact: true }).click()
    const view = page.getByTestId('code-terminal')
    await expect(view).toBeVisible({ timeout: 15_000 })
    await expect(view.getByRole('tab', { name: /run dev/ })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 })
    await expect(page.getByTestId('code-shell')).toBeVisible()
    await shot(page, 'terminal-on-script-run', info)

    // The Session tab: the event log is soft-wrapped text, no mid-word breaks.
    await view.getByRole('tab', { name: 'Session' }).click()
    const log = page.getByTestId('code-session-log')
    await expect(log).toBeVisible({ timeout: 10_000 })
    expect(await log.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('pre-wrap')
    expect(await log.evaluate((el) => getComputedStyle(el).overflowWrap)).toBe('anywhere')
    await shot(page, 'terminal-session-log', info)

    for (const s of await (await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells`, { headers: auth(env) })).json() as { id: string }[]) await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells/${s.id}`, { method: 'DELETE', headers: auth(env) })
  } finally { rmSync(root, { recursive: true, force: true }) }
})
