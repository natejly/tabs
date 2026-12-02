import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A coding session opens in a folder with no prompt: idle, no worker, Files and Diff open; Enter on an empty box does nothing (only the button opens it).
test.use({ keys: false })
const MODE = { id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [{ id: 'default', label: 'Default', isDefault: true }] }
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-ofo-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  writeFileSync(join(d, 'notes.txt'), 'hello\n')
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const stub = (page: Page) => page.addInitScript((engines) => {
  const orig = window.fetch.bind(window)
  ;(window as any).__starts = []
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.pathname === '/api/claude-code/sessions' && init?.method === 'POST') (window as any).__starts.push(JSON.parse(String(init.body)))
    return orig(input, init)
  }
}, [MODE])

test('Empty box: Enter does nothing, the button opens the folder idle with Files and Diff and no prompt sent', async ({ page, env }) => {
  test.setTimeout(180_000)
  await page.route('**/api/claude-code/sessions/*/caps', (r) => r.fulfill({ json: { from: 'session', at: 0 } })) // the real probe spawns the owner's Claude CLI, absent in this run
  const repo = mkRepo('idle-app')
  await call(env, 'POST', '/api/claude-code/repos', { path: repo })
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stub(page)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'idle-app' }).click()

  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.focus(); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__starts)).toEqual([])

  await ncs.getByRole('button', { name: 'Start coding session' }).click()
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const session = page.getByTestId('code-session')
  await expect(session.locator('.ct-owner .ct-bubble')).toHaveCount(0) // nothing was said to a worker
  const sent = await page.evaluate(() => (window as any).__starts)
  expect(sent).toHaveLength(1)
  expect(sent[0].prompt).toBeUndefined()
  const made = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.cwd === repo || s.cwd.includes('idle-app'))
  expect([made.state, made.live]).toEqual(['idle', false])

  await session.getByRole('button', { name: /Files/ }).first().click()
  await expect(page.getByText('notes.txt').first()).toBeVisible()
  await expect(session.locator('.ct-composer textarea')).toBeEnabled() // the owner types the first prompt here
})
