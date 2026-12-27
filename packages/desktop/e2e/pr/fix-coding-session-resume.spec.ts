import type { Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMPORT_HOME, expect, openBotChat, test } from '../fixtures'
import { openSessions, showChat } from '../stage'

// Hand to Bot: one click adopts a terminal session and adds the open Bot to it. Transcript folder is the fixture's fake home.
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
const ID = 'dddddddd-1111-4222-8333-000000000004'
/** Import: a button on an empty list, else in List options. */
const openImport = async (page: Page): Promise<void> => {
  const panel = page.getByTestId('sessions-panel')
  const quiet = panel.getByTestId('sessions-import'), options = panel.getByRole('button', { name: 'List options' })
  await expect(quiet.or(options).first()).toBeVisible()
  if (await quiet.count()) return quiet.click()
  await options.click()
  await page.getByRole('menuitem', { name: 'Import' }).click()
}

test('Hand to Bot imports a terminal session and makes the Bot a participant', async ({ page, env }) => {
  test.setTimeout(120_000)
  const repo = join(mkdtempSync(join(tmpdir(), 'hand-')), 'hand-repo-zq'); mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main'); git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
  const cwd = realpathSync(repo)
  const api = (method: string, path: string, body?: unknown) => fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json() as Promise<any>)
  await api('POST', '/api/claude-code/repos', { path: repo })
  const proj = join(IMPORT_HOME, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')); mkdirSync(proj, { recursive: true })
  const lines = [{ type: 'user', cwd, gitBranch: 'main', timestamp: '2026-11-10T09:00:00Z', message: { role: 'user', content: 'Block the ads' } }, { type: 'assistant', timestamp: '2026-11-10T09:01:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }] } }]
  writeFileSync(join(proj, `${ID}.jsonl`), lines.map((x) => JSON.stringify(x)).join('\n') + '\n')

  test.info().annotations.push({ type: 'allow-console-error', description: '503' }) // the opened tab probes caps, which the fake provider cannot answer
  await openBotChat(page, 'Throwaway')
  await showChat(page)
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await openImport(page)
  const pane = page.getByTestId('import-pane')
  await pane.getByRole('combobox', { name: 'Project' }).click()
  await page.getByRole('option', { name: 'hand-repo-zq' }).click()
  await pane.locator(`[data-native="${ID}"]`).getByTestId('import-hand').click()
  await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 20_000 })
  const s = (await api('GET', '/api/claude-code/sessions')).find((x: any) => x.sdkSessionId === ID)
  expect(s.bots).toContain(env.throwaway)
})

test('a running claude in an unapproved folder is listed (idle transcript) and Hand to Bot approves the folder and hands it over', async ({ page, env }) => {
  test.setTimeout(120_000)
  const ID2 = 'eeeeeeee-1111-4222-8333-000000000005'
  const repo = join(mkdtempSync(join(tmpdir(), 'live-')), 'live-repo-zq'); mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main'); git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
  const cwd = realpathSync(repo)
  const api = (method: string, path: string, body?: unknown) => fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json() as Promise<any>)
  const proj = join(IMPORT_HOME, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')); mkdirSync(proj, { recursive: true })
  const file = join(proj, `${ID2}.jsonl`)
  writeFileSync(file, [{ type: 'user', cwd, gitBranch: 'main', timestamp: '2026-11-10T09:00:00Z', message: { role: 'user', content: 'Idle live run' } }].map((x) => JSON.stringify(x)).join('\n') + '\n')
  const old = new Date(Date.now() - 5 * 3600_000); utimesSync(file, old, old)
  // A process whose argv0 is `claude`, in that folder, outside Boathouse.
  const proc = spawn('bash', ['-c', 'exec -a claude sleep 120'], { cwd, stdio: 'ignore' })
  try {
    test.info().annotations.push({ type: 'allow-console-error', description: '503' })
    await openBotChat(page, 'Throwaway')
    await showChat(page)
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openSessions(page)
    await openImport(page)
    const row = page.getByTestId('import-terminals').locator(`[data-terminal="${ID2}"]`)
    await expect(row).toContainText('running in a terminal now', { timeout: 15_000 })
    await expect(row).toContainText('will not see its messages')
    await row.getByTestId('terminal-hand').click()
    await page.getByRole('button', { name: 'Approve and hand over' }).click()
    await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 20_000 })
    const s = (await api('GET', '/api/claude-code/sessions')).find((x: any) => x.sdkSessionId === ID2)
    expect(s.bots).toContain(env.throwaway)
  } finally { proc.kill() }
})
