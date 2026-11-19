import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// The coding composer moved from the New tab to the top of the Sessions panel (feat/sessions-tab-composer). Fake provider; engines are stubbed at fetch, the start is the real owner-only POST on the throwaway server (or a stubbed failure).
test.use({ keys: false })
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/sessions-composer'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-stc-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const stub = (page: Page, failStart: boolean) => page.addInitScript(([list, fail]) => {
  const orig = window.fetch.bind(window)
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (fail && u.pathname === '/api/claude-code/sessions' && init?.method === 'POST') return new Response(JSON.stringify({ error: 'The repo is not reachable' }), { status: 400, headers: { 'content-type': 'application/json' } })
    return orig(input, init)
  }
}, [ENGINES, failStart] as const)
const boot = async (page: Page, fail = false) => {
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stub(page, fail)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i') // the top rail's pinned panels are the Stage's
}
const pin = (page: Page) => page.locator('.top-rail [data-pin="sessions"]')

test('Sessions panel: coding icon, composer on top, Enter starts a session and opens its tab; New tab is search only', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${n}-${tag}.png` })
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('alpha-app') })
  await boot(page)

  await page.keyboard.press(`${MOD}+t`)
  const nt = page.getByTestId('newtab')
  await expect(nt).toBeVisible()
  await expect(nt.getByRole('radio', { name: 'Coding session' })).toHaveCount(0)
  await expect(nt.getByRole('radiogroup', { name: 'New tab mode' })).toHaveCount(0)
  await expect(nt.getByTestId('omnibox')).toBeVisible()
  await shot('1-newtab')

  await expect(pin(page).locator('svg path[d^="M5.5 4.5 2 8"]')).toHaveCount(1) // the </> glyph, not the checklist
  await shot('2-rail')
  await pin(page).click()
  const panel = page.getByTestId('sessions-panel')
  const ncs = panel.getByTestId('ncs')
  await expect(ncs).toBeVisible()
  const top = await ncs.evaluate((e) => e.getBoundingClientRect().top)
  expect(top).toBeLessThan(await panel.getByTestId('sessions-search').evaluate((e) => e.getBoundingClientRect().top)) // above the search
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0) // no horizontal overflow
  await shot('3-empty')

  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Add a /health route')
  await shot('4-text')
  await box.press('Enter')
  const tab = page.locator('.stage-item[data-kind="code"]')
  await expect(tab).toHaveCount(1)
  await expect(page.getByTestId('code-session').locator('.ct-owner .ct-bubble')).toContainText('Add a /health route') // opened and focused
  await shot('5-started')
  await pin(page).click()
  await expect(page.getByTestId('sessions-panel').getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toHaveValue('') // cleared
  await expect(page.getByTestId('sessions-panel').locator('[data-session]', { hasText: 'Add a /health route' })).toHaveCount(1)
  expect(await page.getByTestId('sessions-panel').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await shot('6-list')
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})

test('⌘T > "Start a coding task…" lands on the Sessions panel with the box focused', async ({ page, env }) => {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('beta-app') })
  await boot(page)
  await page.keyboard.press(`${MOD}+t`)
  await page.getByTestId('newtab').getByRole('option', { name: /Start a coding task/ }).click()
  await expect(page.getByTestId('sessions-panel')).toBeVisible()
  await expect(page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })).toBeFocused()
  await expect(page.locator('.stage-item[data-kind="newtab"]')).toHaveCount(0)
})

test('a failed start keeps the text and shows the error', async ({ page, env }) => {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('gamma-app') })
  await boot(page, true)
  await pin(page).click()
  const ncs = page.getByTestId('ncs')
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('This will fail'); await box.press('Enter')
  await expect(ncs.getByRole('alert')).toContainText('not reachable')
  await expect(box).toHaveValue('This will fail')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(0)
})

test('window shortcuts work with the caret in the composer, and typing still works', async ({ page, env }) => {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('delta-app') })
  await boot(page)
  await pin(page).click()
  const box = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await box.focus(); await box.pressSequentially('abc')
  await expect(box).toHaveValue('abc') // plain keys type
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.locator('.stage-item[data-kind="newtab"]')).toHaveCount(1) // ⌘T from inside the box
  await pin(page).click()
  await page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' }).focus()
  await page.keyboard.press(`${MOD}+,`)
  await expect(page.getByRole('radiogroup', { name: 'Panel side' })).toBeVisible() // ⌘, from inside the box
})

test('an ordinary open of the Sessions panel leaves the cursor alone (the expiring request is in composerRequest.test.ts)', async ({ page, env }) => {
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('echo-app') })
  await boot(page)
  await pin(page).click()
  const box = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await expect(box).not.toBeFocused() // an ordinary open of the panel leaves the cursor alone
})

test('starting from a non-main Bot\'s Sessions panel opens the tab under that Bot, keeps it selected, lists the session, and the hint names the home Bot', async ({ page, env }) => {
  test.setTimeout(120_000)
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('foxtrot-app') })
  const agents: any[] = await call(env, 'GET', '/api/agents')
  const other = agents.find((a) => a.kind === 'bot' && !a.isMain && !a.hidden)
  const home = agents.find((a) => a.isMain) ?? agents.find((a) => a.kind === 'bot')
  await boot(page)
  const tile = page.locator(`.rail .rail-bot[aria-label="${other.name}"]`)
  await tile.click()
  await expect(tile).toHaveAttribute('aria-current', 'page')
  await pin(page).click()
  const ncs = page.getByTestId('ncs')
  await expect(ncs).toContainText(`cards appear in ${home.name}'s chat`)
  const box = ncs.getByRole('textbox', { name: 'Coding request' })
  await box.fill('Start from another Bot'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  await expect(tile).toHaveAttribute('aria-current', 'page') // no jump to the home Bot
  await pin(page).click()
  await expect(page.getByTestId('sessions-panel').locator('[data-session]', { hasText: 'Start from another Bot' })).toHaveCount(1)
  await expect(page.getByTestId('ncs')).toContainText(`cards appear in ${home.name}'s chat`)
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})

test('clicking a main-Bot session in a non-main Bot\'s Sessions list opens its tab under that Bot and the chat does not jump', async ({ page, env }) => {
  test.setTimeout(120_000)
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('golf-app') })
  const agents: any[] = await call(env, 'GET', '/api/agents')
  const other = agents.find((a) => a.kind === 'bot' && !a.isMain && !a.hidden)
  const home = agents.find((a) => a.isMain)
  await boot(page)
  const tile = page.locator(`.rail .rail-bot[aria-label="${other.name}"]`)
  await tile.click()
  await pin(page).click()
  const box = page.getByTestId('ncs').getByRole('textbox', { name: 'Coding request' })
  await box.fill('Homed on main'); await box.press('Enter')
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(1)
  const sess = (await call(env, 'GET', '/api/claude-code/sessions')).find((s: any) => s.title.includes('Homed on main'))
  expect(sess.agentId).toBe(home.id) // homed on the main Bot
  await page.getByRole('button', { name: /^Close tab/ }).first().click()
  await expect(page.locator('.stage-item[data-kind="code"]')).toHaveCount(0)
  await pin(page).click()
  await page.getByTestId('sessions-panel').locator(`[data-session="${sess.id}"]`).click()
  const tab = page.locator('.stage-item[data-kind="code"]')
  await expect(tab).toHaveCount(1)
  await expect(tab).toHaveAttribute('data-bot', other.id)
  await expect(tile).toHaveAttribute('aria-current', 'page') // no jump to the main Bot
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})
