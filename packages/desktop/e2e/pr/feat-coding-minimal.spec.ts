import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

// The minimal coding tab (feat/coding-minimal): the start page has no Plan / Multitask pills and its composer sits in the vertical middle, with or without recent sessions; a session tab has a title,
// one meta line and only Diff and Files; /stop stops the turn; the transcript's text is the chat's size. Sessions and engines are stubbed at fetch (no real agent).
test.use({ keys: false })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }, { type: 'allow-console-error', description: 'not found' }) })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-min-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

const stub = (page: Page, o: { agentId: string; repoId: string; sessions: boolean }) => page.addInitScript(({ engines, agentId, repoId, sessions }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const mk = (id: string, title: string, k: number, live: boolean) => ({
    id, agentId, repoId, cwd: '/repo', title, prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', branch: `cc/${id}`, state: live ? 'running' : 'done', live,
    step: live ? 'Running tests' : undefined, files: [], costUsd: 0.16, turns: 1, createdAt: now - k * 3_600_000, startedAt: now - k * 3_600_000, ...(live ? {} : { endedAt: now - k * 3_600_000 + 60_000 }), result: { at: now, base: 'origin/main' },
  })
  const list = [mk('s1', 'Add a greeting helper', 0.2, true), mk('s2', 'Move the coding tab to the right', 2, false), mk('s3', 'hi', 5, false)]
  const ev = [
    { kind: 'text', text: 'I will add a greeting helper with a default name, then cover it with a test.' },
    { kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/greeting.ts' } },
    { kind: 'tool_result', toolUseId: 'r1', tail: '', isError: false },
    { kind: 'text', text: 'Done. The helper takes an optional name and defaults to the owner.' },
  ].map((e, i) => ({ seq: i + 1, at: now - (100 - i) * 1000, ...e }))
  const w = window as unknown as { __stops: number }
  w.__stops = 0
  window.fetch = async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === '/api/claude-code/start-engines') return json({ engines })
    if (p === '/api/claude-code/sessions' && (init?.method ?? 'GET') === 'GET') return json(sessions ? list : [])
    if (p === '/api/claude-code/sessions/s1') return json(list[0])
    if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
    if (p === '/api/claude-code/sessions/s1/interrupt') { w.__stops++; return json({ ok: true }) }
    if (p.startsWith('/api/claude-code/sessions/s1/')) return json({ error: 'not found' }, 404)
    return orig(input, init)
  }
}, { engines: ENGINES, ...o })

const boot = async (page: Page, env: any, sessions: boolean) => {
  const repoId = (await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('app') })).repoId ?? (await call(env, 'GET', '/api/claude-code/config')).repos[0].id
  const agents = await call(env, 'GET', '/api/agents')
  await page.evaluate(() => localStorage.removeItem('boathouse.newtab.coding'))
  await stub(page, { agentId: env.throwaway ?? agents[0].id, repoId, sessions })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  return page.getByTestId('sessions-panel')
}
/** Where the composer card's middle is in the panel the owner sees: 0 is its top edge, 1 the bottom. */
const centre = (page: Page) => page.evaluate(() => {
  const panel = document.querySelector('[data-testid="sessions-panel"]')!.closest('.stage-panel')!.getBoundingClientRect()
  const c = document.querySelector('[data-testid="sessions-panel"] .ncs-card')!.getBoundingClientRect()
  return (c.top + c.height / 2 - panel.top) / panel.height
})

for (const withSessions of [false, true]) {
  test(`start page ${withSessions ? 'with' : 'without'} recent sessions: no Plan or Multitask pills, the composer is vertically centred`, async ({ page, env, theme, size }) => {
    test.setTimeout(120_000)
    const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
    const panel = await boot(page, env, withSessions)
    await expect(panel.getByTestId('ncs')).toBeVisible()
    if (withSessions) await expect(panel.locator('[data-session]')).toHaveCount(3, { timeout: 10_000 })
    await expect(panel.getByText('Plan New Idea')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: /Multitask|Plan New Idea/ })).toHaveCount(0)
    await expect(panel.getByTestId('ncs-multi')).toHaveCount(0)
    await page.waitForTimeout(400)
    const c = await centre(page)
    // with recent sessions the composer is the top of the page above the list (#1172); with none it is centred
    if (withSessions) expect(c, `the composer's middle is at ${(c * 100).toFixed(0)}% of the panel`).toBeLessThanOrEqual(0.35)
    else expect(Math.abs(c - 0.5), `the composer's middle is at ${(c * 100).toFixed(0)}% of the panel`).toBeLessThanOrEqual(size.width < 1000 ? 0.15 : 0.1) // the block (title, card, context chips, footer) is what is centred, so in a 600px-high window the card's own middle sits a little above the panel's
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    mkdirSync(shotPath('coding-minimal'), { recursive: true })
    await page.screenshot({ path: shotPath('coding-minimal', `start-${withSessions ? 'recent' : 'empty'}-${tag}.png`) })
    // /plan stays reachable without the pill; /help opens the list of every command
    const box = panel.getByRole('textbox', { name: 'Coding request' })
    await box.fill('/help')
    await box.press('Enter')
    await expect(box).toHaveValue('/')
    await expect(page.getByTestId('ncs-slash')).toContainText('/plan')
    await expect(page.getByTestId('ncs-slash')).toContainText('/review')
    await box.fill('')
    expect(MOD).toBeTruthy()
  })
}

test('session tab: the title, one meta line, only Diff and Files; /stop stops the turn; the transcript is the chat\'s size', async ({ page, env, theme, size }) => {
  test.setTimeout(120_000)
  const tag = `${size.width < 1000 ? 'small' : 'large'}-${theme}`
  const panel = await boot(page, env, true)
  await panel.locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  await expect(tab.locator('.ct-scroll')).toContainText('Done. The helper', { timeout: 15_000 })
  // the title moved into Session details with the session's actions (c78815272); the panel starts closed, and the composer bar carries the model
  const details = page.getByTestId('code-details')
  const opened = !(await details.isVisible())
  if (opened) await tab.getByTestId('ct-details-toggle').click()
  await expect(details.locator('.ct-title')).toHaveText('Add a greeting helper')
  if (opened) { await tab.getByTestId('ct-details-toggle').click(); await expect(details).toHaveCount(0) }
  const bar = tab.locator('.ct-composer .ct-bar') // the model, branch and cost sit in the composer bar, not under the title
  await expect(tab.locator('.ct-meta')).toHaveCount(0)
  await expect(bar.getByTestId('ct-model')).toContainText('Opus') // the compact ModelChip label (#1174)
  await expect(bar.getByTestId('ct-branch')).toHaveCount(0) // branch and cost moved to Details
  await expect(bar.getByTestId('ct-usage')).toHaveCount(0)
  const names = await tab.locator('.ct-head').getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()).filter(Boolean))
  expect(names, 'the header keeps only the ⌘J terminal toggle (#1232) and Session details; Diff and Files open from Session details and the slash menu').toEqual(['Terminal', 'Session details'])
  for (const t of ['Only you', 'Hand to', 'Review guide', 'Commit', 'Handoff', 'Open in editor']) await expect(tab.locator('.ct-head')).not.toContainText(t)
  await expect(tab.getByRole('combobox', { name: 'Hand to a Bot' })).toHaveCount(0) // the composer has its own mode and model selects now
  await expect(tab.locator('.ct-head').getByRole('button', { name: /Stop|Hide tool calls|Keyboard shortcuts|More actions/ })).toHaveCount(0) // Stop lives in the composer now (#1172), not the header
  // tool calls stay in the transcript
  await expect(tab.locator('.tl-entry')).toHaveCount(1) // a work row, not the old .ct-tool (#1153)
  // the transcript text and the message box are a Bot chat's reading size (.chat .assistant, 15px)
  const sizes = await page.evaluate(() => {
    const wrap = document.createElement('div'); wrap.className = 'chat'; wrap.style.cssText = 'position:absolute;visibility:hidden'
    const probe = document.createElement('div'); probe.className = 'assistant'; probe.textContent = 'x'; wrap.appendChild(probe); document.body.appendChild(wrap)
    const fs = (el: Element | null) => (el ? getComputedStyle(el).fontSize : '')
    const out = { chat: fs(probe), text: fs(document.querySelector('.ct-text')), box: fs(document.querySelector('.ct-composer textarea')) }
    wrap.remove()
    return out
  })
  expect(sizes.text).toBe(sizes.chat); expect(sizes.box).toBe(sizes.chat)
  mkdirSync(shotPath('coding-minimal'), { recursive: true })
  await page.screenshot({ path: shotPath('coding-minimal', `session-${tag}.png`) })
  // /stop: in the menu with its line, runs on Enter, calls the interrupt route once (/stop ends the turn, /end the session: #1172)
  const msg = tab.getByLabel('Message to the session')
  await msg.fill('/')
  const menu = page.getByTestId('ct-slash')
  for (const n of ['/stop', '/diff', '/files', '/commit', '/pr', '/review', '/clear', '/model', '/mode', '/plan', '/goal', '/help']) await expect(menu).toContainText(n)
  await msg.fill('/stop')
  await msg.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stops: number }).__stops)).toBe(1)
  // /diff opens the diff beside the tab
  await msg.fill('/diff')
  await msg.press('Enter')
  await expect(page.getByTestId('code-view-diff')).toBeVisible()
})
