import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, openBotChat, test } from '../fixtures'
import { shotPath } from '../shot'
import { showChat } from '../stage'

// Fake provider + fake SDK (BOATHOUSE_FAKE_PROVIDER): no real claude, no model call. Temp git repos only.
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-auto-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', d, ...a]); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a Bot codes in a known repo: its own tab opens in front, no picker; an unknown folder is one Allow card in the chat', async ({ page, env, theme, size }) => {
  test.setTimeout(120_000)
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: shotPath('code-session-auto-start', `${n}-${tag}.png`) })
  const known = mkRepo('known-repo')
  const fresh = mkRepo('fresh-repo')
  await call(env, 'POST', '/api/claude-code/repos', { path: known })
  writeFileSync(env.fakeScript, JSON.stringify({
    known: { match: 'zz-known', tool: 'code', input: { action: 'start', repo: 'known-repo', prompt: 'Add a farewell file', title: 'Add farewell', worktree: 'none' } },
    fresh: { match: 'zz-fresh', tool: 'code', input: { action: 'start', repo: fresh, prompt: 'Add notes', title: 'Add notes', worktree: 'none' } },
  }))
  await openBotChat(page, 'Throwaway')
  const send = async (t: string) => { await showChat(page); const b = page.locator('.composer textarea'); await b.fill(t); await b.press('Enter') }
  const sessions = (): Promise<any[]> => call(env, 'GET', '/api/claude-code/sessions')
  const approve = async () => { const b = page.getByRole('button', { name: 'Approve', exact: true }).first(); if (await b.isVisible().catch(() => false)) await b.click() }

  await send('zz-known')
  await expect.poll(async () => { await approve(); return (await sessions()).some((s) => s.title === 'Add farewell') }, { timeout: 30_000 }).toBe(true)
  // The session's own tab is open and in front; nothing was asked.
  await expect(page.locator('.stage-item[data-kind="code"]:not(.kept)').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  // The tab is named by the task alone; engine and repo are its tooltip.
  const tab = page.locator('.top-rail .bs-tab.on [role="tab"]')
  await expect(tab).toHaveAttribute('aria-label', 'Add farewell')
  await expect(tab).toHaveAttribute('title', 'Claude Code · known-repo', { timeout: 10_000 })
  // The running card never shows a timer before it counts, and the chip and the line agree.
  await showChat(page)
  const run = page.getByRole('group', { name: /^Coding "Add farewell"/ })
  await expect(run).toBeVisible()
  const first = await run.innerText()
  expect(first).toContain('Add farewell') // title and repo are still on the card
  expect(first).toContain('known-repo')
  expect(first).not.toMatch(/Starting ·|00:00/)
  expect(first).not.toMatch(/Running[\s\S]*Starting|Starting[\s\S]*Running/)
  await expect(page.getByText('Choose repo')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Choose a repo folder' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0)
  await shot('known-repo-tab')
  const tabs = await page.locator('.stage-item[data-kind="code"]:not(.kept)').count()

  await send('zz-fresh')
  await showChat(page)
  const card = page.locator('.wg').filter({ hasText: /Let Throwaway work in .*fresh-repo\?/ })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('.wg-title')).toHaveText('Let Throwaway work in fresh-repo?') // the folder name, not its path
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
  await expect(card).toContainText('Started in fresh-repo')
  await expect.poll(() => page.locator('.stage-item[data-kind="code"]:not(.kept)').count()).toBeGreaterThan(tabs - 1)
  await shot('allowed')
  for (const s of await sessions()) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
