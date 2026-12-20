import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { openSettingsPage } from '../settingsNav'
import { openSessions } from '../stage'

// Settings > General > Appearance > "Bot chats" and "Coding sessions" each have a Show tool calls switch: off hides tool rows on that surface only; replies, owner messages, approvals and the working line stay.
// Bot chat: the scripted fake model runs real tools. Coding session: stubbed session routes (the fake Claude engine never calls a tool), as feat-cc-rewind does.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

const BOT = 'Show tool calls in Bot chats', CODE = 'Show tool calls in coding sessions'
const toggle = async (page: Page, on: boolean, name = BOT) => {
  await openSettingsPage(page, 'General')
  const sw = page.getByRole('switch', { name })
  await expect(sw).toBeVisible()
  if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', String(on))
}
const put = (env: { url: string; token: string }, body: Record<string, boolean>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const setViaApi = (env: { url: string; token: string }, on: boolean) => put(env, { showCodeToolCalls: on })
const resetAll = (env: { url: string; token: string }) => put(env, { showBotToolCalls: true, showCodeToolCalls: true })

let before = ''
test.beforeEach(({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({
    ...JSON.parse(before),
    'hide-quick': { match: 'hidetools quick', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {} }], final: 'Hide tools quick finished.' },
    'hide-push': { match: 'hidetools approve', tool: 'box_shell', input: { command: 'git push --force origin main' } },
    'hide-hold': { match: 'hidetools hold', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {}, holdMs: 5000 }, { tool: 'calendar_list', input: {}, holdMs: 5000 }], final: 'Hold finished.' },
  }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before); await resetAll(env) })

test('Bot chat: tool rows hide and return live, text and approval stay, the working line stays, and it persists', async ({ page, env }) => {
  test.setTimeout(150_000)
  const name = 'Bot 12'
  const say = async (text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
  const tools = page.locator('.bot-fold')

  await test.step('default: on, and the tool rows show', async () => {
    await openSettingsPage(page, 'General')
    await expect(page.getByRole('switch', { name: BOT })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('switch', { name: CODE })).toHaveAttribute('aria-checked', 'true')
    await openBotChat(page, name)
    await say('hidetools quick')
    await expect(page.getByText('Hide tools quick finished.')).toBeVisible({ timeout: 30_000 })
    await expect(tools.first()).toBeVisible()
    await say('hidetools approve')
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible({ timeout: 30_000 })
    expect(await tools.count()).toBeGreaterThanOrEqual(2)
  })

  await test.step('off: tool rows gone at once, the reply and the pending approval stay', async () => {
    await toggle(page, false)
    await openBotChat(page, name)
    await expect(tools).toHaveCount(0)
    await expect(page.getByText('Hide tools quick finished.')).toBeVisible()
    await expect(page.getByText('hidetools quick')).toBeVisible() // the owner's own message
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Approve/ })).toBeEnabled()
    await page.locator(`${SHOWN_CHAT} .approval.pending`).getByRole('button', { name: /^Not now/ }).click()
    await expect(page.locator(`${SHOWN_CHAT} .approval.pending`)).toHaveCount(0)
  })

  await test.step('off, a turn running tools: the working sign shows, no tool row appears, the reply lands', async () => {
    await page.evaluate(() => { // every text the status line shows during the turn
      const w = window as unknown as { __seen: string[] }
      w.__seen = []
      new MutationObserver(() => { const t = document.querySelector('.stream-dots .activity-line')?.textContent; if (t && !w.__seen.includes(t)) w.__seen.push(t) }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })
    await say('hidetools hold')
    const sign = page.getByTestId('stream-dots')
    await expect(sign).toBeVisible({ timeout: 20_000 })
    await expect(sign).toHaveAttribute('aria-label', /is working/)
    await expect(tools).toHaveCount(0)
    await expect(page.getByText('Hold finished.')).toBeVisible({ timeout: 40_000 })
    await expect(tools).toHaveCount(0)
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)
    expect(seen.join(' | '), 'the status line spoke while the tools were hidden').toMatch(/Reading your calendar|Working|Thinking/)
  })

  await test.step('on again: the earlier tool rows are back without a reload', async () => {
    await toggle(page, true)
    await openBotChat(page, name)
    await expect.poll(() => tools.count()).toBeGreaterThanOrEqual(2)
    await expect(page.getByText('Hide tools quick finished.')).toBeVisible()
  })

  await test.step('persists across a reload (stored on the server)', async () => {
    await toggle(page, false)
    await page.reload()
    await page.locator('.rail').waitFor()
    await openBotChat(page, name)
    await expect(page.getByText('Hide tools quick finished.')).toBeVisible()
    await expect(tools).toHaveCount(0)
    await toggle(page, true)
  })
})

type Ev = Record<string, unknown>
const tool = (id: string, name: string, input: Record<string, unknown>, tail = 'ok'): Ev[] => [{ kind: 'tool_use', id, name, input }, { kind: 'tool_result', toolUseId: id, tail, isError: false }]
const settled: Ev[] = [
  { kind: 'note', text: 'Owner: first request', from: 'owner', first: true },
  { kind: 'status', state: 'running' },
  { kind: 'text', text: 'Looking at the repo first.' },
  ...tool('u1', 'Bash', { command: 'ls src', description: 'List src' }),
  ...tool('u2', 'Read', { file_path: '/repo/src/a.ts' }),
  { kind: 'text', text: 'Alpha final answer.' },
  { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 4000, subtype: 'success' },
  { kind: 'status', state: 'idle' },
  { kind: 'note', text: 'Owner: second request', from: 'owner' },
  { kind: 'status', state: 'running' },
  ...tool('u3', 'Bash', { command: 'pnpm lint', description: 'Lint' }),
  ...tool('u4', 'Bash', { command: 'pnpm build', description: 'Build' }),
  { kind: 'text', text: 'Bravo narration stays.' },
]

async function boot(page: Page, env: { url: string; token: string; throwaway: string }, o: { events: Ev[]; state: 'running' | 'waiting' }): Promise<ReturnType<Page['getByTestId']>> {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, o }: any) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const state = o.state
    const ev = o.events.map((e: any, i: number) => ({ seq: i + 1, at: now - (o.events.length - i) * 2000, ...e }))
    const waiting = state === 'waiting' ? { kind: 'approval', approvalId: 'a1', title: 'Claude Code: Bash', toolName: 'Bash', command: 'rm -rf node_modules', detail: 'In /repo\nrm -rf node_modules' } : undefined
    const session = () => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper', state, live: true, step: 'Running tests', files: [], costUsd: 0.42, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' }, ...(waiting ? { waiting } : {}) })
    const data = { sessionId: 's1', title: 'Add greeting helper', repo: 'repo', branch: 'cc/add-greeting-helper', state, live: true, phase: state === 'waiting' ? 'needs_you' : 'running', step: 'Running tests', files: [], filesCount: 0, costUsd: 0.42, turns: 2, startedAt: now - 60_000, ...(waiting ? { waiting } : {}) }
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 't3-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "Add greeting helper"', data } }] })
      if (p === '/api/claude-code/sessions/s1/rewind-points') return json({ points: [] })
      if (p === '/api/claude-code/sessions') return json([session()])
      if (p === '/api/claude-code/sessions/s1') return json(session())
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e: any) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p === '/api/claude-code/sessions/s1/approval') return json({ kind: 'approval', approvalId: 'a1', toolUseId: 'u', surface: 'host_shell', title: 'Claude Code: Bash', toolName: 'claude_code.Bash', summary: 'Run a command', detail: waiting?.detail, command: waiting?.command, status: 'pending', actionHash: 'a'.repeat(64), remember: 'Always allow for this session' })
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: 'cc/add-greeting-helper', base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, o })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}

test('Coding session: tool rows hide and return live, messages and the live activity line stay', async ({ page, env }) => {
  test.setTimeout(120_000)
  const tab = await boot(page, env, { events: [...settled, ...tool('u5', 'Bash', { command: 'pnpm test', description: 'Run tests' }).slice(0, 1)], state: 'running' })
  const lane = tab.locator('.ct-lane')
  await expect(lane).toContainText('Bravo narration stays.', { timeout: 20_000 })

  await test.step('default: tool rows, groups and the settled turn fold show', async () => {
    await expect(lane.locator('.tl-row, .tl-foldbtn').first()).toBeVisible()
    await expect(lane.getByTestId('tl-live')).toBeVisible()
    await expect(lane.locator('.tl-foldbtn')).toContainText('Worked for')
    expect(await lane.locator('.tl-group, .tl-row').count()).toBeGreaterThan(2)
  })

  await test.step('off (the open tab follows the setting live): only messages and the one activity line remain', async () => {
    await setViaApi(env, false)
    await expect(lane.locator('.tl-foldbtn')).toHaveCount(0, { timeout: 15_000 })
    await expect(lane.locator('.tl-group:not(.tl-live)')).toHaveCount(0)
    await expect(lane.locator('.tl-row')).toHaveCount(1) // the live row, nothing else
    const live = lane.getByTestId('tl-live')
    await expect(live).toBeVisible()
    await expect(live).toContainText('Run tests')
    await expect(live.locator('button')).toHaveCount(0) // no list to open: the calls are hidden
    for (const t of ['first request', 'Looking at the repo first.', 'Alpha final answer.', 'second request', 'Bravo narration stays.']) await expect(lane).toContainText(t)
    await expect(lane).not.toContainText('Read a.ts')
    await expect(lane).not.toContainText('pnpm lint')
  })

  await test.step('on again: the rows are back', async () => {
    await setViaApi(env, true)
    await expect(lane.locator('.tl-foldbtn')).toContainText('Worked for', { timeout: 15_000 })
    await expect(lane.getByTestId('tl-live').locator('button')).toHaveCount(1)
  })
})

test('Coding session: a pending approval stays when tool rows are hidden', async ({ page, env }) => {
  test.setTimeout(120_000)
  await setViaApi(env, false)
  const tab = await boot(page, env, { events: [...settled, ...tool('u5', 'Bash', { command: 'rm -rf node_modules' }).slice(0, 1)], state: 'waiting' })
  await expect(tab.locator('.ct-lane')).toContainText('Bravo narration stays.', { timeout: 20_000 })
  await expect(tab.locator('.ct-lane .tl-group:not(.tl-live), .ct-lane .tl-foldbtn')).toHaveCount(0)
  const card = tab.locator('.ct-ask .approval')
  await expect(card).toBeVisible()
  await expect(card.getByRole('button', { name: /^Approve|^Allow/ }).first()).toBeEnabled()
})

test('Settings: the two switches are independent and an old showToolCalls value seeds both', async ({ page, env }) => {
  test.setTimeout(120_000)
  const get = async () => (await (await fetch(`${env.url}/api/settings`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as Record<string, unknown>
  const state = async (name: string) => page.getByRole('switch', { name }).getAttribute('aria-checked')
  await test.step('Bot off leaves coding on, and the reverse', async () => {
    await toggle(page, false, BOT)
    expect(await state(CODE)).toBe('true')
    await expect.poll(async () => (await get()).showBotToolCalls).toBe(false)
    expect((await get()).showCodeToolCalls).toBe(true)
    await toggle(page, true, BOT)
    await toggle(page, false, CODE)
    expect(await state(BOT)).toBe('true')
    await expect.poll(async () => (await get()).showCodeToolCalls).toBe(false)
    expect((await get()).showBotToolCalls).toBe(true)
    await toggle(page, true, CODE)
  })
  await test.step('migration: a stored old showToolCalls:false (no new keys) turns both off', async () => {
    const Database = createRequire(join(process.cwd(), '..', 'server', 'package.json'))('better-sqlite3')
    const db = new Database(join(env.root, 'data', 'server.db'))
    const row = db.prepare("SELECT value FROM settings WHERE key='settings'").get() as { value: string }
    const { showBotToolCalls: _b, showCodeToolCalls: _c, ...rest } = JSON.parse(row.value)
    db.prepare("UPDATE settings SET value=? WHERE key='settings'").run(JSON.stringify({ ...rest, showToolCalls: false }))
    db.close()
    const s = await get()
    expect(s.showBotToolCalls).toBe(false)
    expect(s.showCodeToolCalls).toBe(false)
    await page.reload()
    await page.locator('.rail').waitFor()
    await openSettingsPage(page, 'General')
    await expect(page.getByRole('heading', { name: 'Bot chats' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Coding sessions' })).toBeVisible()
    expect(await state(BOT)).toBe('false')
    expect(await state(CODE)).toBe('false')
  })
})

test('Bot switch off does not hide coding-session rows; coding off does not hide Bot rows', async ({ page, env }) => {
  test.setTimeout(150_000)
  const say = async (text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter') }
  await put(env, { showBotToolCalls: true, showCodeToolCalls: false })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotChat(page, 'Bot 12')
  await say('hidetools quick')
  await expect(page.getByText('Hide tools quick finished.')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.bot-fold').first()).toBeVisible() // Bot rows stay with coding off
  await put(env, { showBotToolCalls: false, showCodeToolCalls: true })
  await expect(page.locator('.bot-fold')).toHaveCount(0, { timeout: 15_000 })
  const tab = await boot(page, env, { events: settled, state: 'running' })
  await expect(tab.locator('.ct-lane')).toContainText('Bravo narration stays.', { timeout: 20_000 })
  await expect(tab.locator('.ct-lane .tl-row, .ct-lane .tl-group, .ct-lane .tl-foldbtn').first()).toBeVisible() // coding rows stay with Bot off
})
