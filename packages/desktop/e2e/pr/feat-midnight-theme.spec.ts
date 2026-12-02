import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contrast, themeById } from '@boathouse/protocol'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { gotoUrl, openNewTab, openSessions } from '../stage'

// Midnight: a third theme next to Light and Dark. It is a dark base (data-theme='dark', so every dark rule applies) with its own id (data-theme-id='midnight') and tokens.
// SHOTS=<dir> also saves the chat, a coding tab, Settings, the New tab and a web tab as <dir>/midnight-*.png.
const SHOTS = process.env.SHOTS
const m = themeById('midnight')
test.use({ theme: 'midnight', keys: false, size: { width: 1440, height: 900 } })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }, { type: 'allow-console-error', description: 'not found' }) })

const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

const token = (page: Page, name: string) => page.evaluate((n) => { const p = document.createElement('div'); p.style.background = `var(${n})`; document.body.appendChild(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c }, name)
const hex = (c: string) => '#' + (c.match(/\d+/g) ?? []).slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')
const attrs = (page: Page) => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, id: document.documentElement.dataset.themeId }))

test('Midnight is seeded as dark-based: data-theme dark, data-theme-id midnight, the Midnight tokens, readable text', async ({ page }) => {
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'midnight' })
  expect(hex(await token(page, '--bg'))).toBe(m.t.bg)
  expect(hex(await token(page, '--surface'))).toBe(m.t.surface)
  expect(hex(await token(page, '--accent'))).toBe(m.t.accent)
  expect(hex(await token(page, '--glass-rail-bg'))).toBe('#000000')
  expect(hex(await token(page, '--bg-sunk'))).toBe('#000000')
  expect(contrast(m.t.text, m.t.bg)).toBeGreaterThanOrEqual(7)
  expect(contrast(m.t.text3, m.t.surface)).toBeGreaterThanOrEqual(4.5)
})

test('picking Midnight in Settings applies it, survives a reload, and picking Dark undoes it', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  const group = page.getByRole('radiogroup', { name: 'Theme' })
  await expect(group.getByRole('radio')).toHaveText(['Light', 'Dark', 'Midnight'])
  await expect(group.getByRole('radio', { name: 'Midnight' })).toHaveAttribute('aria-checked', 'true')
  await group.getByRole('radio', { name: 'Dark', exact: true }).click()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'dark' })
  expect(hex(await token(page, '--bg'))).toBe('#171717')
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).theme, { message: 'Dark saved before the next pick' }).toBe('dark')
  await group.getByRole('radio', { name: 'Midnight' }).click()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'midnight' })
  expect(hex(await token(page, '--bg'))).toBe(m.t.bg)
  // The Stage is a step lighter than the panel and takes its greys from Midnight tokens, not the Dark ones.
  expect(hex(await token(page, '--stage-bg'))).toBe('#0f0f0f')
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).theme, { message: 'saved on the server' }).toBe('midnight')
  await page.reload(); await page.locator('.rail').waitFor()
  await expect.poll(() => attrs(page)).toEqual({ theme: 'dark', id: 'midnight' })
})

test('Midnight reaches the Stage surfaces and renders the New tab without console errors', async ({ page }) => {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  const grey = await page.evaluate(() => { const s = document.querySelector('.stage'); const cs = getComputedStyle(s!); return [cs.getPropertyValue('--bg').trim(), cs.getPropertyValue('--surface').trim(), cs.backgroundColor] })
  expect(grey[0]).toBe('#0f0f0f'); expect(grey[1]).toBe('#181818'); expect(hex(grey[2]!)).toBe('#0f0f0f')
})

// ---- screenshots (SHOTS=dir) ----
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]

test('screenshots (SHOTS=dir)', async ({ page, env }) => {
  test.skip(!SHOTS, 'SHOTS not set')
  test.setTimeout(180_000)
  mkdirSync(SHOTS!, { recursive: true })
  const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/midnight-${n}.png` }) }
  // chat with a few messages (Bot 01, Stage hidden)
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  void auth
  await page.locator('.rail .rail-bot').nth(1).click()
  const box = page.getByRole('textbox').last()
  await box.fill('Show me what a status update looks like, with a list and a code sample.')
  await box.press('Enter')
  await page.waitForTimeout(2500)
  await shot('chat')
  // Settings
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  await shot('settings')
  await page.keyboard.press('Escape')
  // New tab
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await shot('newtab')
  // web tab
  const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Plain page</title><body style="font:16px sans-serif;padding:32px"><h1>A web page</h1><p>Pages stay light inside the dark shell.</p>') })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  try {
    await gotoUrl(page, `http://127.0.0.1:${(srv.address() as { port: number }).port}/`)
    await page.waitForTimeout(1500)
    await shot('web')
  } finally { srv.close() }
  // coding tab: a stubbed session
  const d = join(mkdtempSync(join(tmpdir(), 'midnight-')), 'app'); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  const repoId = (await call(env, 'POST', '/api/claude-code/repos', { path: d })).repoId ?? (await call(env, 'GET', '/api/claude-code/config')).repos[0].id
  const agentId = (await call(env, 'GET', '/api/agents'))[0].id
  await page.addInitScript(({ engines, agentId, repoId }) => {
    const orig = window.fetch.bind(window)
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const s1 = { id: 's1', agentId, repoId, cwd: '/repo', title: 'Add a greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', branch: 'cc/s1', state: 'running', live: true, step: 'Running tests', files: [], costUsd: 0.16, turns: 1, createdAt: now - 720_000, startedAt: now - 720_000 }
    const ev = [
      { kind: 'text', text: 'I will add a greeting helper with a default name, then cover it with a test.' },
      { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/greeting.ts' } },
      { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false },
      { kind: 'text', text: 'Done. The helper takes an optional name and defaults to the owner.' },
    ].map((e, i) => ({ seq: i + 1, at: now - (100 - i) * 1000, ...e }))
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href); const p = u.pathname
      if (p === '/api/claude-code/start-engines') return json({ engines })
      if (p === '/api/claude-code/sessions' && (init?.method ?? 'GET') === 'GET') return json([s1])
      if (p === '/api/claude-code/sessions/s1') return json(s1)
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/')) return json({ error: 'not found' }, 404)
      return orig(input, init)
    }
  }, { engines: ENGINES, agentId, repoId })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  const panel = await openSessions(page)
  await panel.locator('[data-session="s1"]').click()
  await expect(page.getByTestId('code-session').locator('.ct-scroll')).toContainText('Done. The helper', { timeout: 15_000 })
  await shot('coding')
})
