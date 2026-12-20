import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { shotPath } from '../shot'
import { openNewTab, showChat } from '../stage'

// Fake provider + fake SDK (BOATHOUSE_FAKE_PROVIDER): no real claude, no model call. Temp git repos only.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-auto-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', d, ...a]); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

deleteBotsItCreates()
test('a Bot codes in a known repo: its own tab opens in the background (not selected), no picker; an unknown folder is one Allow card in the chat', async ({ page, env, theme, size }) => {
  test.setTimeout(120_000)
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: shotPath('code-session-auto-start', `${n}-${tag}.png`) })
  const known = mkRepo('known-repo')
  const fresh = mkRepo('fresh-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: known })
  writeFileSync(env.fakeScript, JSON.stringify({
    known: { match: 'zz-known', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: 'known-repo', prompt: 'Add a farewell file', title: 'Add farewell', worktree: 'none' } }] },
    fresh: { match: 'zz-fresh', steps: [{ tool: 'tool_search', input: { query: 'code' } }, { tool: 'code', input: { action: 'start', repo: fresh, prompt: 'Add notes', title: 'Add notes', worktree: 'none' } }] },
  }))
  // Its own Bot: an earlier turn on the shared Throwaway may have read an untrusted page, and a tainted conversation gets an approval card for `code start` instead of the Allow card.
  await call(env, 'POST', '/api/agents', { name: 'Coder Bot' })
  await openBotChat(page, 'Coder Bot')
  await openNewTab(page) // a Stage with a tab in front: the Bot's session joins its strip in the background (a Chat-only window has no strip)
  const send = async (t: string) => { await showChat(page); const b = page.locator(`${SHOWN_CHAT} .composer textarea:visible`); await b.fill(t); await b.press('Enter') }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approve = async () => { const b = page.getByRole('button', { name: 'Approve', exact: true }).first(); if (await b.isVisible().catch(() => false)) await b.click() }

  await send('zz-known')
  await expect.poll(async () => { await approve(); return (await sessions()).some((s) => s.title === 'Add farewell') }, { timeout: 30_000 }).toBe(true)
  // The tab opens on its own in the background: in the strip, marked new, never selected. Nothing was asked.
  const strip = page.locator('.top-rail .bs-tab[data-kind="code"]')
  await expect(strip.first()).toBeVisible({ timeout: 15_000 })
  await expect(strip.first()).toHaveAttribute('data-new', 'true')
  await expect(strip.first()).not.toHaveClass(/\bon\b/)
  // The tab is named by the task alone; engine and repo are its tooltip.
  const tab = strip.first().locator('[role="tab"]')
  await expect(tab).toHaveAttribute('aria-label', 'Add farewell')
  await tab.click() // engine and repo fill the tooltip once the tab has been shown
  await expect(tab).toHaveAttribute('title', /Claude Code · known-repo/, { timeout: 10_000 })
  await showChat(page)
  await expect(page.getByText('Choose repo')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Choose a repo folder' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0)
  await shot('known-repo-tab')
  const tabs = await strip.count()

  await send('zz-fresh')
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: /Let Coder Bot work in .*fresh-repo\?/ })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('.wg-title')).toHaveText('Let Coder Bot work in fresh-repo?') // the folder name, not its path
  await expect(card).toContainText('/fresh-repo') // the path is the muted second line, full path on hover
  await expect(card.locator('[title$="fresh-repo"]')).toHaveCount(1)
  await expect(card).toContainText('Task: Add notes')
  expect((await sessions()).filter((s) => s.title === 'Add notes')).toHaveLength(0) // nothing starts before Allow
  expect((await call(env, 'GET', '/api/claude-code/config')).repos.map((r: any) => r.label)).not.toContain('fresh-repo')
  await expect(page.getByText('Choose folder')).toHaveCount(0)
  await shot('allow-card')
  await showChat(page) // 900px: the session's tab has the window
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect.poll(async () => (await sessions()).find((s) => s.title === 'Add notes')?.state, { timeout: 30_000 }).toBe('running')
  expect((await call(env, 'GET', '/api/claude-code/config')).repos.map((r: any) => r.label)).toContain('fresh-repo')
  await expect.poll(() => strip.count()).toBeGreaterThan(tabs - 1)
  await shot('allowed')
  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
