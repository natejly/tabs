import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IMPORT_HOME, expect, openBotChat, test } from '../fixtures'
import { openSessions, showChat } from '../stage'

// Hand to Bot: one click adopts a terminal session and adds the open Bot to it. Transcript folder is the fixture's fake home.
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
const ID = 'dddddddd-1111-4222-8333-000000000004'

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
  await page.getByTestId('sessions-panel').getByTestId('sessions-import').click()
  const pane = page.getByTestId('import-pane')
  await pane.getByRole('combobox', { name: 'Project' }).click()
  await page.getByRole('option', { name: 'hand-repo-zq' }).click()
  await pane.locator(`[data-native="${ID}"]`).getByTestId('import-hand').click()
  await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 20_000 })
  const s = (await api('GET', '/api/claude-code/sessions')).find((x: any) => x.sdkSessionId === ID)
  expect(s.bots).toContain(env.throwaway)
})
