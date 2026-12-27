import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// Terminal and Files views of the coding tab against the REAL server routes: the session is a real row in the throwaway server's database, its worktree a real git repo
// made here. Only the chat transcript is stubbed (it holds the card that opens the tab). Shots: large-dark and small-light, BOATHOUSE_NO_FOCUS=1.
test.use({ keys: false })
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/tab-term'
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const shot = (page: any, name: string, info: any) => page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` })

const auth = (env: any) => ({ authorization: `Bearer ${env.token}` })

function worktree() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tabterm-')))
  const wt = join(root, 'wt')
  mkdirSync(wt)
  const git = (...a: string[]) => execFileSync('git', ['-C', wt, ...a], { stdio: 'ignore' })
  git('init', '-q')
  mkdirSync(join(wt, 'src')); mkdirSync(join(wt, 'node_modules')); mkdirSync(join(root, 'outside'))
  writeFileSync(join(wt, 'src', 'greeting.ts'), 'export function greet(who = "you") {\n  return `hello ${who}`\n}\n')
  writeFileSync(join(wt, 'README.md'), '# Demo\n\nA tiny project.\n')
  writeFileSync(join(wt, '.gitignore'), 'node_modules/\n')
  writeFileSync(join(wt, 'node_modules', 'dep.js'), 'x')
  writeFileSync(join(wt, '.env'), 'TOKEN=do-not-show')
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ name: 'demo', scripts: { hello: 'echo SCRIPT-OK-$((6*7))', build: 'echo building' } }))
  writeFileSync(join(root, 'outside', 'secret.txt'), 'OUTSIDE')
  symlinkSync(join(root, 'outside'), join(wt, 'escape'))
  return { root, wt }
}

/** `dev`: Dev mode on before the page loads (the Terminal view is Dev mode only; the fixture resets it per test). */
async function boot(page: any, env: any, wt: string, dev = false) {
  const sessionId = `tt${Date.now()}`
  const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
  const db = new Database(join(env.root, 'data', 'server.db'))
  const now = Date.now()
  const rec = {
    id: sessionId, agentId: env.throwaway, repoId: 'r1', cwd: wt, title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper',
    state: 'done', live: false, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 60_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' },
  }
  db.prepare('INSERT INTO claude_code_sessions(id, agent_id, data) VALUES(?,?,?)').run(sessionId, env.throwaway, JSON.stringify(rec))
  db.close()
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: auth(env) })).json() as { id: string; currentSessionId: string }[]
  const chatSession = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, chatSession }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const t = Date.now()
    const data = { sessionId, title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state: 'running', live: true, phase: 'running', step: 'Running tests', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: t - 60_000 }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'tt-1', agentId, sessionId: chatSession, createdAt: t, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, chatSession })
  if (dev) await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${sessionId}"]`).click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 15_000 })
  return { tab, sessionId }
}

test('terminal: watch tab, an owner shell in the worktree, a project script, close', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const { root, wt } = worktree()
  try {
    const { tab, sessionId } = await boot(page, env, wt, true)
    await tab.locator('.ct-head').click(); await page.keyboard.press('ControlOrMeta+Shift+KeyJ') // the Terminal button is gone (#1132): the Dev mode key opens it
    const view = page.getByTestId('code-terminal')
    await expect(view).toBeVisible({ timeout: 10_000 })
    await expect(view.getByRole('tab', { name: 'Session' })).toBeVisible()
    await expect(page.getByTestId('code-term-view')).toBeVisible() // watching the session's own terminal
    await page.waitForTimeout(500)
    await shot(page, 'terminal-watch', info)
    await view.getByRole('button', { name: 'New terminal' }).click()
    const shell = page.getByTestId('code-shell')
    await expect(shell).toBeVisible({ timeout: 10_000 })
    await expect(shell.locator('.xterm')).toBeVisible({ timeout: 10_000 })
    await shell.locator('.xterm').click()
    await page.keyboard.type('echo E2E-$((6*7)) && pwd -P')
    await page.keyboard.press('Enter')
    await expect(shell.locator('.xterm-rows')).toContainText('E2E-42', { timeout: 15_000 })
    await expect(shell.locator('.xterm-rows')).toContainText(wt, { timeout: 5000 }) // cwd is the worktree
    await page.waitForTimeout(400)
    await shot(page, 'terminal-shell', info)
    // project scripts quick-run: an argv-spawned `npm run hello` in its own tab
    await view.getByRole('button', { name: 'Scripts' }).click()
    await page.getByRole('menuitem', { name: 'hello' }).click()
    const sheet = page.getByTestId('script-confirm') // every script run is confirmed first: the real package manager path, the body, hooks
    await expect(sheet).toContainText('echo SCRIPT-OK-$((6*7))', { timeout: 10_000 })
    await expect(sheet).toContainText(/\/npm run hello/)
    await shot(page, 'terminal-confirm', info)
    await page.getByRole('dialog').getByRole('button', { name: 'Run', exact: true }).click()
    await expect(view.getByRole('tab', { name: /run hello/ })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('code-shell').locator('.xterm-rows')).toContainText('SCRIPT-OK-42', { timeout: 20_000 })
    await expect(page.getByText(/Finished\.|Exited with code/)).toBeVisible({ timeout: 20_000 })
    await shot(page, 'terminal-script', info)
    // the shells exist only through the owner routes: not in the generic terminal list a device can read
    const generic = await (await fetch(`${env.url}/api/coding/terminals`, { headers: auth(env) })).json()
    const mine = await (await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells`, { headers: auth(env) })).json() as { id: string }[]
    expect(mine.length).toBe(2)
    expect(generic.map((x: { id: string }) => x.id).filter((id: string) => mine.some((m) => m.id === id))).toEqual([]) // other specs' sessions share this worker's server: only this session's shells matter
    expect((await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells`)).status).toBe(401)
    await view.getByRole('button', { name: 'Close terminal' }).click()
    await expect.poll(async () => ((await (await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells`, { headers: auth(env) })).json()) as unknown[]).length).toBe(1)
    for (const s of await (await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells`, { headers: auth(env) })).json() as { id: string }[]) await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/shells/${s.id}`, { method: 'DELETE', headers: auth(env) })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('files: tree hides .git and ignored files, previews a file, never serves an escape or a secret', async ({ page, env }, info) => {
  test.setTimeout(90_000)
  const { root, wt } = worktree()
  try {
    const { tab, sessionId } = await boot(page, env, wt)
    await expect(tab.getByTestId('ct-dock-toggle')).toHaveAccessibleName('Terminal') // the ⌘J dock toggle (#1232) is in the header in plain mode; Terminal is no view button there
    await expect(tab.locator('.ct-actions').getByRole('button', { name: 'Terminal', exact: true })).toHaveCount(1)
    await tab.getByRole('button', { name: 'Files', exact: true }).click()
    const view = page.getByTestId('code-files')
    await expect(view.getByRole('button', { name: 'src', exact: true })).toBeVisible({ timeout: 10_000 })
    await expect(view.getByRole('button', { name: /README\.md/ })).toBeVisible()
    await expect(view.getByRole('button', { name: /^\.git$/ })).toHaveCount(0)
    await expect(view.getByRole('button', { name: /node_modules/ })).toHaveCount(0)
    await expect(view.getByRole('button', { name: /^escape/ })).toBeDisabled() // a link out of the worktree
    await expect(view.getByRole('button', { name: /^\.env/ })).toBeDisabled() // a secret file
    await view.getByRole('button', { name: 'src', exact: true }).click()
    await view.getByRole('button', { name: /greeting\.ts/ }).click()
    const pv = page.getByTestId('files-preview')
    await expect(pv).toContainText('export function greet', { timeout: 10_000 })
    await expect(pv.getByRole('button', { name: 'Open in editor' })).toBeVisible()
    await page.waitForTimeout(500)
    await shot(page, 'files-preview', info)
    const back = view.getByRole('button', { name: 'Files', exact: true })
    if (await back.isVisible()) await back.click() // a narrow pane shows one side at a time
    await view.getByRole('button', { name: 'File tree options' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Show ignored' }).click()
    await expect(view.getByRole('button', { name: /node_modules/ })).toBeVisible({ timeout: 10_000 })
    await expect(view.getByRole('button', { name: /^\.git$/ })).toHaveCount(0)
    await shot(page, 'files-ignored', info)
    const at = (q: string) => fetch(`${env.url}/api/claude-code/sessions/${sessionId}/${q}`, { headers: auth(env) })
    expect((await at('file?path=../outside/secret.txt')).status).toBe(400)
    expect((await at(`file?path=${encodeURIComponent(join(root, 'outside', 'secret.txt'))}`)).status).toBe(400)
    expect((await at('file?path=escape/secret.txt')).status).toBe(403)
    expect((await at('files?path=escape')).status).toBe(403)
    expect((await at('file?path=.env')).status).toBe(403)
    expect((await at('file?path=.git/config')).status).toBe(403)
    expect((await fetch(`${env.url}/api/claude-code/sessions/${sessionId}/file?path=README.md`)).status).toBe(401)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
