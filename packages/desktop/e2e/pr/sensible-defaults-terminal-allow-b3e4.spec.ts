import { deleteBotsItCreates, expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { openSettingsPage } from '../settingsNav'
import { openSessions } from '../stage'

// Sensible defaults: a new Bot starts with every tool (its own computer included), Bot replies are bubbles, and tool rows are hidden until the owner turns them on.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })
deleteBotsItCreates()

const hdr = (env: { token: string }) => ({ authorization: `Bearer ${env.token}`, 'content-type': 'application/json' })
const get = async <T,>(env: { url: string; token: string }, path: string) => (await (await fetch(env.url + path, { headers: hdr(env) })).json()) as T

test('Bot chat at the product defaults: the reply is a bubble and the tool row is hidden', async ({ page, env }) => {
  test.setTimeout(120_000)
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'sd-quick': { match: 'sensible quick', tool: '', input: {}, steps: [{ tool: 'calendar_list', input: {} }], final: 'Sensible defaults finished.' } }, null, 2))
  const put = (body: Record<string, unknown>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env), body: JSON.stringify(body) })
  try {
    await put({ showBotToolCalls: false }) // the product default; this suite's server is seeded with tool rows shown
    expect((await get<{ messageBubbles: string }>(env, '/api/settings')).messageBubbles).toBe('on') // untouched by the seed
    await openBotChat(page, 'Bot 13')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('sensible quick'); await box.press('Enter')
    const reply = page.locator(`${SHOWN_CHAT} .transcript.bubbles .bub.bub-agent`).filter({ hasText: 'Sensible defaults finished.' })
    await expect(reply).toBeVisible({ timeout: 30_000 })
    // a real bubble, not only the layout class: it paints its own surface and has the owner bubble's rounded shape
    const look = await reply.locator('.assistant').first().evaluate((el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, radius: parseFloat(c.borderTopLeftRadius), pad: parseFloat(c.paddingLeft) } })
    expect(look.bg).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
    expect(look.radius).toBeGreaterThanOrEqual(12)
    expect(look.pad).toBeGreaterThanOrEqual(12)
    if (process.env.B3E4_SHOTS) await page.screenshot({ path: `/tmp/b3e4-bot-${test.info().project.name}.png` })
    await expect(page.locator(`${SHOWN_CHAT} .bub.bub-user`).filter({ hasText: 'sensible quick' })).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .bot-fold`)).toHaveCount(0)
    await openSettingsPage(page, 'Chat')
    const calls = page.getByRole('radiogroup', { name: 'Tool calls in Bot chats' })
    await expect(calls.getByRole('radio', { name: 'Hidden' })).toHaveAttribute('aria-checked', 'true')
    await calls.getByRole('radio', { name: 'All' }).click() // one choice brings them back, for turns already in the chat too
    await expect(calls.getByRole('radio', { name: 'All' })).toHaveAttribute('aria-checked', 'true')
    await page.locator('.settings-scrim').click({ position: { x: 4, y: 4 } }) // Settings is a modal: close it before the palette
    await expect(page.locator('.settings-scrim')).toHaveCount(0)
    await openBotChat(page, 'Bot 13')
    await expect(page.locator(`${SHOWN_CHAT} .bot-fold`).first()).toBeVisible()
  } finally { writeFileSync(env.fakeScript, before); await put({ showBotToolCalls: true }) }
})

test('New Bot: every tool starts checked and the Bot is created with everything', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('New bot'); await page.locator('.palette').getByRole('option', { name: /New bot/i }).first().click()
  const dialog = page.getByRole('dialog', { name: /New Bot/ })
  await expect(dialog).toBeVisible()
  await page.getByRole('button', { name: /Skip, I'll fill it in/ }).click()
  await page.getByLabel('Name', { exact: true }).fill('Everything Bot')
  const picks = dialog.getByRole('group', { name: 'Tools' }).getByRole('checkbox')
  expect(await picks.count()).toBeGreaterThanOrEqual(8)
  for (const box of await picks.all()) await expect(box).toBeChecked() // Gmail, Messages and Logins too: nothing is keyword-driven any more
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()

  const bot = (await get<{ id: string; name: string; plugins: string[] }[]>(env, '/api/agents')).find((a) => a.name === 'Everything Bot')!
  expect(bot).toBeTruthy()
  const apps = await get<{ id: string; defaultOn?: boolean; alwaysOn?: boolean }[]>(env, '/api/apps')
  const offForNew = apps.filter((a) => !a.alwaysOn && a.defaultOn === false).map((a) => a.id)
  expect(offForNew.filter((id) => !id.startsWith('mcp:'))).toEqual([]) // only catalog connections nobody has connected yet say "Off for new Bots"
  for (const id of ['botcomputer', 'computer', 'mac', 'google', 'imessage', 'meetings', 'vault', 'claude-code']) expect(bot.plugins, id).toContain(id)
  for (const a of apps.filter((x) => !x.alwaysOn && !offForNew.includes(x.id))) expect(bot.plugins, a.id).toContain(a.id)
})

// ---- coding sessions: stubbed session routes (the fake engine never calls a tool), as feat-tool-call-toggles-per-surface does ----
type Ev = Record<string, unknown>
const tool = (id: string, name: string, input: Record<string, unknown>, tail = 'ok'): Ev[] => [{ kind: 'tool_use', id, name, input }, { kind: 'tool_result', toolUseId: id, tail, isError: false }]
const events: Ev[] = [
  { kind: 'note', text: 'Owner: fix the greeting helper', from: 'owner', first: true },
  { kind: 'status', state: 'running' },
  ...tool('t1', 'TaskCreate', { subject: 'Read the helper', activeForm: 'Reading the helper' }, 'Task #1 created successfully: Read the helper'),
  ...tool('t2', 'TaskCreate', { subject: 'Write the fix', activeForm: 'Writing the fix' }, 'Task #2 created successfully: Write the fix'),
  ...tool('t3', 'TaskCreate', { subject: 'Run the tests' }, 'Task #3 created successfully: Run the tests'),
  ...tool('t4', 'TaskUpdate', { taskId: '1', status: 'completed' }, 'Updated task #1 status'),
  ...tool('t5', 'TaskUpdate', { taskId: '2', status: 'in_progress' }, 'Updated task #2 status'),
  ...Array.from({ length: 14 }, (_, i) => ({ kind: 'text', text: `Step ${i + 1}: a paragraph of narration long enough to fill the lane, so the transcript scrolls under the header and its top edge can be checked.` })),
]
async function bootSession(page: Page, env: { url: string; token: string; throwaway: string }): Promise<ReturnType<Page['getByTestId']>> {
  const agents = await get<{ id: string; currentSessionId: string }[]>(env, '/api/agents')
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.addInitScript(({ agentId, sessionId, events }: { agentId: string; sessionId: string; events: Record<string, unknown>[] }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const ev = events.map((e, i) => ({ seq: i + 1, at: now - (events.length - i) * 2000, ...e }))
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Fix greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/fix-greeting', state: 'running', live: true, step: 'Writing the fix', files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' } }
    const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: session.branch, state: 'running', live: true, phase: 'running', step: session.step, files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: now - 60_000 }
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      const p = u.pathname
      if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'sd-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
      if (p === '/api/claude-code/sessions/s1/rewind-points') return json({ points: [] })
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/s1') return json(session)
      if (p === '/api/claude-code/sessions/s1/events') return json(ev.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0)))
      if (p.startsWith('/api/claude-code/sessions/s1/git')) return json({ branch: session.branch, base: 'main', forge: { kind: 'github', label: 'GitHub', noun: 'pull request' }, dirty: false, changed: [], changedCount: 0, working: false, hooks: false, upstream: false, ahead: 0, behind: 0, pushed: false, can: { commit: 'Nothing to commit.' }, next: null })
      if (/\/api\/coding\/terminals/.test(p)) return json(p === '/api/coding/terminals' ? [] : { ok: true })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId, events })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  return page.getByTestId('code-session')
}

test('Coding session: the side panel starts closed, task tools show as the checklist, text fades under the header, and the session takes its own theme', async ({ page, env }, info) => {
  test.skip(!info.project.name.startsWith('large'), 'large only: at 900px the New tab\'s Start coding button never settles under the stubbed running session, so the helper cannot open it')
  test.setTimeout(120_000)
  const put = (body: Record<string, unknown>) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: hdr(env), body: JSON.stringify(body) })
  try {
    const tab = await bootSession(page, env)
    const lane = tab.locator('.ct-lane')
    await expect(lane).toContainText('Step 14:', { timeout: 20_000 })

    // side panel: closed until the owner opens it
    await expect(tab.getByTestId('ct-details-toggle')).toHaveAttribute('aria-pressed', 'false')

    // Claude Code's TaskCreate / TaskUpdate calls are the checklist above the composer, not tool rows
    const todos = tab.getByTestId('ct-todos')
    await expect(todos).toContainText('1 of 3')
    await expect(todos).toContainText('Writing the fix')
    await todos.getByRole('button').first().click()
    await expect(todos.locator('li')).toHaveText([/Read the helper/, /Write the fix/, /Run the tests/])
    await expect(lane.getByText(/TaskCreate|TaskUpdate/)).toHaveCount(0)

    // the transcript fades out at its top edge
    const mask = await tab.locator('.ct-scroll').evaluate((el) => { const c = getComputedStyle(el); return c.maskImage || c.webkitMaskImage })
    expect(mask).toMatch(/linear-gradient/)

    // its own theme: the frame carries that theme's tokens while the app keeps its own
    const frame = page.locator('.ct-frame')
    const appTheme = await page.evaluate(() => document.documentElement.dataset.themeId)
    await expect(frame).not.toHaveAttribute('data-theme-id', /.+/) // the app's theme until the owner picks
    const other = appTheme === 'solarized-light' ? 'nord' : 'solarized-light'
    await put({ codeTheme: other })
    await expect(frame).toHaveAttribute('data-theme-id', other, { timeout: 15_000 })
    const bg = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(await bg('[data-testid="code-session"]')).toBe('rgb(253, 246, 227)') // Solarized Light's canvas
    expect(await page.evaluate(() => document.documentElement.dataset.themeId)).toBe(appTheme)
    if (process.env.B3E4_SHOTS) await page.screenshot({ path: `/tmp/b3e4-code-${test.info().project.name}.png` })
    await put({ codeTheme: '' })
    await expect(frame).not.toHaveAttribute('data-theme-id', /.+/, { timeout: 15_000 })
  } finally { await put({ codeTheme: '' }) }
})
