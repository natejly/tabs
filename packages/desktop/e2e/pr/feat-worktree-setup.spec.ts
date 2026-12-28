import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openSessions } from '../stage'
import { shotPath } from '../shot'

// Coding replies' file and web links, the Stop button on a session's server, and the project's own actions in Settings.
// The session is stubbed at fetch; the settings test uses the real server.
const OUT = shotPath('feat-worktree-setup')
mkdirSync(OUT, { recursive: true })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }, { type: 'allow-console-error', description: 'status of 400' }) })

async function stub(page: Page, agentId: string, sessionId: string) {
  await page.addInitScript(({ agentId, sessionId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const svg = (c: string) => new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${c}"/><circle cx="600" cy="400" r="200" fill="white"/></svg>`, { headers: { 'content-type': 'image/svg+xml' } })
    const now = Date.now()
    const s = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Look at screenshots', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'b', costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: [], state: 'idle', live: false, phase: 'ready', result: { at: now, base: 'origin/main', branch: 'b', commitsAhead: 0, filesChanged: 0, insertions: 0, deletions: 0, dirty: false } }
    const e = [
      { kind: 'note', text: 'Owner: look', from: 'owner', first: true },
      { kind: 'text', text: 'Fixed in [the greeting](/repo/src/greeting.ts#L3), see [the folder](src/) and [the guide](https://example.com/guide?v=2).' },
      { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 9000, subtype: 'success' },
    ].map((x, i) => ({ seq: i + 1, at: now - 100_000 + i * 2000, ...x }))
    const calls: string[] = []
    ;(window as unknown as { calls: string[] }).calls = calls
    window.fetch = async (input, init) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'm-1', agentId, sessionId, createdAt: now, body: { kind: 'notice', text: 'Stubbed' } }], hasMore: false })
      if (p === '/api/claude-code/sessions') return json([s])
      const m = /^\/api\/claude-code\/sessions\/s1(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[1] ?? ''
        if (rest === '') return json(s)
        if (rest === '/files') { const d = u.searchParams.get('path') ?? ''; if (d === 'src/greeting.ts') return json({ error: 'Not a folder' }, 400); return json({ path: d, entries: d === 'src' ? [{ name: 'greeting.ts', path: 'src/greeting.ts', kind: 'file', size: 60 }] : [{ name: 'src', path: 'src', kind: 'dir' }], truncated: false }) }
        if (rest === '/file') return json({ path: 'src/greeting.ts', size: 60, binary: false, truncated: false, text: 'export const a = 1\nexport const b = 2\nexport const greet = 3\n', version: 'v1' })
        if (rest === '/ports/stop') { calls.push(String(init?.body)); return json({ ok: true }) }
        if (rest === '/ports') return json({ ports: calls.length ? [] : [{ port: 5173, pid: 4242, process: 'node' }] })
        if (rest === '/actions') return json({ actions: [{ id: 'dev', name: 'Dev server', command: 'pnpm dev' }], auto: false, live: [] })
        if (rest === '/events') return json(e.filter((x) => x.seq > Number(u.searchParams.get('after') ?? 0)))
        if (rest === '/rewind-points') return json({ points: [] })
        if (rest === '/details') return json({ machine: 'Mac', cwd: '/repo', editors: [], live: false })
        if (rest === '/diff') return json({ base: 'origin/main', files: [] })
        if (rest === '/git') return json({ branch: 'b', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, changed: [], can: {} })
        if (/^\/(ports|shells|scripts|lineage|branches)$/.test(rest)) return json(rest === '/ports' ? { ports: [] } : rest === '/lineage' ? { items: [] } : rest === '/scripts' ? { pm: 'npm', scripts: [], baseKnown: true, changed: [] } : rest === '/branches' ? { current: 'b', branches: ['main'] } : [])
      }
      return orig(input, init)
    }
  }, { agentId, sessionId })
}

test('a file link opens that file at its line; a web link is shown whole', async ({ page, env }) => {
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
  await expect(tab.getByRole('button', { name: 'the guide' })).toBeVisible()
  await expect(tab.getByText('(https://example.com/guide?v=2)')).toBeVisible()
  await expect(tab.getByRole('button', { name: 'the greeting' })).toHaveCSS('text-decoration-line', 'underline')
  await page.screenshot({ path: `${OUT}/1-links.png` })

  await tab.getByRole('button', { name: 'the greeting' }).click()
  await expect(page.getByTestId('files-code')).toContainText('export const greet = 3')
  await page.screenshot({ path: `${OUT}/2-file-at-line.png` })
})

test('a folder link shows the folder; a server row can be stopped', async ({ page, env }) => {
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
  await tab.getByTestId('ct-details-toggle').click()
  const stop = page.getByTestId('dp-server-stop')
  await expect(stop).toBeVisible()
  await page.screenshot({ path: `${OUT}/3-server-stop.png` })
  await stop.click()
  await expect(stop).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual(['{"pid":4242,"port":5173}'])
  await tab.getByRole('button', { name: 'the folder' }).click()
  await expect(page.locator('.fv-row[data-path="src/greeting.ts"]')).toBeVisible()
})

test('the owner adds an action to a project and gives it a key; both are saved', async ({ page, env }) => {
  test.setTimeout(90_000)
  const dir = mkdtempSync(join(tmpdir(), 'tabs-actions-'))
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const read = async () => (await (await fetch(`${env.url}/api/claude-code/config`, { headers })).json()) as { repos: { id: string; actions?: { id: string; command: string; runOnWorktreeCreate?: boolean }[] }[] }
  try {
    const cfg = await read()
    const put = await fetch(`${env.url}/api/claude-code/config`, { method: 'PUT', headers, body: JSON.stringify({ ...cfg, repos: [{ id: 'rx', label: 'Site', path: dir, base: '' }] }) })
    expect(put.ok).toBe(true)
    await page.route('**/api/pulls/config', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })) // as fix-qa-qf-m.spec.ts does
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'coding/git')
    await page.locator('.settings-page .code-repo summary', { hasText: 'Project options' }).click()
    const box = page.getByTestId('repo-actions')
    await box.getByTestId('repo-action-add').click()
    await box.getByRole('textbox', { name: 'Action name' }).fill('Dev server')
    await box.getByRole('textbox', { name: 'Command' }).fill('pnpm dev --port $TABS_PORT')
    await box.getByRole('checkbox', { name: 'Run when a new worktree is made' }).check()
    await box.getByRole('combobox', { name: 'Keyboard shortcut' }).click()
    await page.getByRole('option', { name: /1$/ }).filter({ visible: true }).first().click()
    await box.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${OUT}/4-actions-settings.png` })
    await box.getByRole('textbox', { name: 'Command' }).focus()
    await box.getByRole('textbox', { name: 'Command' }).press('Enter') // the card saves itself
    await expect.poll(async () => (await read()).repos[0]?.actions?.[0]?.command).toBe('pnpm dev --port $TABS_PORT')
    const a = (await read()).repos[0]!.actions![0]!
    expect(a.runOnWorktreeCreate).toBe(true)
    const settings = await (await fetch(`${env.url}/api/settings`, { headers })).json() as { keybindings: { command: string; key: string }[] }
    expect(settings.keybindings).toContainEqual({ command: `script.${a.id}.run`, key: 'Mod+Alt+Shift+1' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
