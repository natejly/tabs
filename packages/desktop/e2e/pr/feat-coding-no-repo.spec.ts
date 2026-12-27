import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'
import { shotsDir } from '../shots'

// Start a coding session with no repo through the start box: a scratch folder, no project. Real server, fake engine.
test.use({ keys: false })
const SHOTS = shotsDir('coding-no-repo')
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const stubEngines = (page: Page) => page.addInitScript((list) => {
  const orig = window.fetch.bind(window)
  ;(window as any).__starts = []
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (u.pathname === '/api/claude-code/sessions' && init?.method === 'POST') (window as any).__starts.push(JSON.parse(String(init.body)))
    return orig(input, init)
  }
}, ENGINES)
const openComposer = async (page: Page) => {
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await expect(page.getByTestId('ncs')).toBeVisible()
}

test.beforeEach(({}, info) => { test.skip(info.project.name.startsWith('small'), 'the Sessions panel sits under the chat at the small size; the large sizes cover the start box') })

test('a session starts with no repo: pick "No Repo" and Enter runs it in a scratch folder', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  // scratch folders go to a temp root, never the owner's ~/boathouse-scratch
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'cc-norepo-'))), 'scratch')
  await call(env, 'PUT', '/api/claude-code/config', { ...(await call(env, 'GET', '/api/claude-code/config')), scratchRoot: root })
  const d = join(mkdtempSync(join(tmpdir(), 'cc-norepo-repo-')), 'alpha-app'); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  await call(env, 'POST', '/api/claude-code/repos', { path: d })
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stubEngines(page)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  await openComposer(page)
  const ncs = page.getByTestId('ncs')
  await ncs.getByRole('button', { name: /^Project:/ }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: /No Repo/ })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/1-menu-${tag}.png` })
  await page.getByRole('menuitemcheckbox', { name: /No Repo/ }).click()
  await expect(ncs.getByRole('button', { name: 'Project: No Repo' })).toBeVisible()
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Sketch a tiny script with no repo')
  await box.press('Enter')
  const session = page.getByTestId('code-session')
  await expect(session.locator('.ct-owner .ct-bubble')).toContainText('Sketch a tiny script with no repo')
  await expect(session.getByText('Scratch folder')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/2-started-${tag}.png` })
  const sent = await page.evaluate(() => (window as any).__starts)
  expect(sent[0]).toMatchObject({ repoId: 'scratch', scratch: true })
  const made = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.prompt?.startsWith('Sketch a tiny script'))
  expect(made.scratch).toBe(true)
  expect(made.cwd.startsWith(root)).toBe(true)
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
