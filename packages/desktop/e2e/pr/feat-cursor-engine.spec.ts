import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { openStagePanel, showChat } from '../stage'

// The Cursor engine against the scripted fake SDK (server/src/plugins/cursor-engine/fakesdk.mjs, own HOME; BOATHOUSE_CURSOR_SDK/_HOME are set in e2e/fixtures.ts): no @cursor/sdk call and no Cursor account is ever touched.
const OUT = process.env.CURSOR_SHOTS ?? join(import.meta.dirname, '..', '..', 'test-results', 'screenshots', 'cursor-engine')
let repo = ''
test.use({ keys: false }) // no provider keys anywhere
test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
  repo = mkdtempSync(join(tmpdir(), 'cursor-e2e-repo-'))
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', repo, ...a])
})

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const shot = async (page: Page, name: string, theme: string) => { await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) }) }
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }

test('Cursor engine: the Models card says Ready and "agent decides", say "use cursor" to start, a start card then a command card gate it, Stop ends it', async ({ page, env, theme }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  test.setTimeout(240_000)
  const bot = env.throwaway
  const st = await call(env, 'GET', '/api/cursor/status?fresh=1')
  expect([st.state, st.enforcesAsk, st.email]).toEqual(['ready', false, 'fake@example.test'])
  await call(env, 'POST', '/api/claude-code/repos', { path: repo, label: 'cursor-repo' })

  // Settings > Models: the status card, the "agent decides" chip, and the engine in the default select.
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const card = page.locator('[data-setting="models.cursor"]')
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(card.getByText('Agent decides what to ask')).toBeVisible()
  await expect(card).toContainText('signed in as fake@example.test')
  await expect(page.locator('[data-setting="models.coding-engine"] select option')).toContainText(['Claude Code', 'OpenCode', 'Codex', 'Cursor'])
  await card.scrollIntoViewIfNeeded()
  await shot(page, 'settings-models', theme)
  // The default-engine select shows the chip once Cursor is the default (and not before).
  const engineRow = page.locator('[data-setting="models.coding-engine"]')
  await expect(engineRow.locator('[data-chip="agent-decides"]')).toHaveCount(0)
  await call(env, 'PUT', '/api/opencode/default-engine', { engine: 'cursor' })
  await openSettingsPage(page, 'general')
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  await expect(engineRow.locator('[data-chip="agent-decides"]')).toBeVisible({ timeout: 30_000 })
  await engineRow.scrollIntoViewIfNeeded()
  await shot(page, 'settings-default-chip', theme)
  await call(env, 'PUT', '/api/opencode/default-engine', { engine: 'claude-code' })

  // Connections > Apps: a Cursor tile opening the same card plus its sessions.
  await openSettingsPage(page, 'connections')
  const tile = page.locator('.app-card', { hasText: 'Cursor' }).first()
  await expect(tile).toBeVisible()
  await tile.click()
  await expect(page.getByRole('region', { name: 'Cursor sessions' })).toContainText('No Cursor sessions yet')
  await shot(page, 'app-view', theme)

  // Starting it by words: the Bot's script says "use cursor" (the engine word), no picker.
  await call(env, 'PATCH', `/api/agents/${bot}`, { autoMode: false })
  const pidFile = join(repo, 'long.pid')
  writeFileSync(env.fakeScript, JSON.stringify({
    ok: { match: 'cu-run-ok', tool: 'code', input: { action: 'start', repo, prompt: 'SHELL: echo cursor-ran > ran.txt && echo streamed-to-terminal', title: 'Cursor run', worktree: 'none', engine: 'use cursor' } },
    long: { match: 'cu-run-long', tool: 'code', input: { action: 'start', repo, prompt: `SHELL: echo $$ > ${pidFile}; sleep 300`, title: 'Cursor long', worktree: 'none', engine: 'cursor' } },
  }))
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const sessions = async (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const send = (text: string) => call(env, 'POST', '/api/sendPrompt', { agentId: bot, text, messageId: crypto.randomUUID() })
  /** Approves the Bot's own start card (a write tool) if its mode asks for it, until the session exists; the session's cards are answered by the test. */
  const started = async (title: string) => {
    for (let i = 0; i < 90 && !(await sessions()).some((x) => x.title === title); i++) {
      await showChat(page).catch(() => undefined) // a narrow window shows the Stage over the chat
      const b = page.getByRole('button', { name: 'Approve', exact: true }).first()
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined)
      await page.waitForTimeout(500)
    }
  }

  await send('cu-run-ok')
  await started('Cursor run')
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Cursor run')?.engine, { timeout: 60_000 }).toBe('cursor')
  // First a start card that says Boathouse cannot prove every path is gated, in any mode.
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Cursor run')?.waiting?.toolName, { timeout: 60_000 }).toBe('mcp__cursor__start_session')
  await showChat(page)
  const start = page.locator('.approval.pending').filter({ hasText: 'cannot prove' })
  await expect(start).toContainText('cannot prove')
  await shot(page, 'start-card', theme)
  await start.getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click') // a real click lands beside the button while the card scrolls and grows its key hints
  // Then the command itself asks, with its exact text, through the hook; nothing ran before the answer.
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Cursor run')?.waiting?.toolName, { timeout: 60_000 }).toBe('Bash')
  expect((await sessions()).find((s) => s.title === 'Cursor run')?.waiting?.detail).toContain('echo cursor-ran')
  expect(existsSync(join(repo, 'ran.txt'))).toBe(false)
  await shot(page, 'command-card', theme)
  await page.locator('.approval.pending').filter({ hasText: 'echo cursor-ran' }).getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click')
  await expect.poll(() => existsSync(join(repo, 'ran.txt')), { timeout: 60_000 }).toBe(true)
  expect(readFileSync(join(repo, 'ran.txt'), 'utf8').trim()).toBe('cursor-ran')
  const row = (await sessions()).find((s) => s.title === 'Cursor run')!
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Cursor run')?.state, { timeout: 30_000 }).toBe('idle')
  await expect.poll(async () => (await call(env, 'GET', `/api/claude-code/sessions/${row.id}/term?after=0`)).text, { timeout: 30_000 }).toContain('streamed-to-terminal')
  await showChat(page)
  await shot(page, 'session-done', theme)

  // The Computer tab lists it with the engine's name.
  await openStagePanel(page, 'Details')
  const computer = await openStagePanel(page, 'Computer')
  const listed = computer.locator('[data-session]').filter({ hasText: 'Cursor run' })
  await expect(listed).toBeVisible({ timeout: 20_000 })
  await expect(listed.locator('[data-engine="Cursor"]')).toBeVisible()
  await shot(page, 'computer-sessions', theme)

  // A long command: Stop ends the session and the command with it.
  await send('cu-run-long')
  await started('Cursor long')
  // Answer this session's cards (the start card, then the command) as they show; the start card may already be answered by `started`'s own click.
  const seenTools = new Set<string>()
  for (let i = 0; i < 120 && !existsSync(pidFile); i++) {
    const w = (await sessions()).find((x) => x.title === 'Cursor long')?.waiting?.toolName
    if (w) {
      seenTools.add(w)
      await showChat(page)
      await page.locator('.approval.pending').first().getByRole('button', { name: 'Approve', exact: true }).dispatchEvent('click', undefined, { timeout: 3000 }).catch(() => undefined)
    }
    await page.waitForTimeout(500)
  }
  if (!seenTools.has('Bash')) console.log('SESSIONS', JSON.stringify((await sessions()).map((x) => ({ t: x.title, s: x.state, w: x.waiting?.toolName, e: x.error, l: x.live }))), [...seenTools])
  expect(seenTools.has('Bash')).toBe(true)
  await expect.poll(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '', { timeout: 30_000 }).toBe(true)
  const cmd = Number(readFileSync(pidFile, 'utf8').trim())
  const long = (await sessions()).find((s) => s.title === 'Cursor long')!
  expect(alive(cmd) && alive(long.pid)).toBe(true)
  await call(env, 'POST', `/api/claude-code/sessions/${long.id}/stop`)
  await expect.poll(() => alive(cmd) || alive(long.pid), { timeout: 15_000 }).toBe(false)
  await expect.poll(async () => (await sessions()).find((s) => s.id === long.id)?.live, { timeout: 15_000 }).toBe(false)

  // Sign out through the card: it then says "Not signed in" in plain words, and signing back in is offered.
  await openSettingsPage(page, 'models')
  await openCodingAgents(page)
  const c2 = page.locator('[data-setting="models.cursor"]')
  await c2.getByRole('button', { name: 'Sign out' }).click()
  await expect(c2.getByText('Not signed in', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(c2.getByRole('button', { name: 'Sign in with Cursor' })).toBeVisible()
  await c2.scrollIntoViewIfNeeded()
  await shot(page, 'settings-signed-out', theme)
  await call(env, 'POST', '/api/cursor/login') // the fake finishes its own sign-in
  await expect.poll(async () => (await call(env, 'GET', '/api/cursor/status?fresh=1')).state, { timeout: 30_000 }).toBe('ready')

  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
