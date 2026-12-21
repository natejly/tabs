import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { devOn } from '../devMode'
import { openSessions } from '../stage'

// Only a message that is itself waiting is muted; a reply to an earlier message never clears it, and nothing else turns muted. Bot chat (real server queue) and the Claude Code tab (stubbed session).
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/queued-only'
const AFTER = process.env.QA_SHOT_TAG ?? 'after'

test.describe('Bot chat', () => {
  let before = ''
  test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'qo-slow': { match: 'qo slow calendar', tool: 'calendar_list', input: {}, reply: 'qo slow reply finished', holdMs: 12_000 } }, null, 2)); mkdirSync(SHOTS, { recursive: true }) })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

  test('two queued messages are each muted, the running one and older ones never are, and each turns normal once a turn takes it up', async ({ page, theme }) => {
    test.setTimeout(150_000)
    await devOn(page) // Alt+Enter (queue) is a Dev mode key; Enter steers
    await openBotChat(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    const user = (t: string) => page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: t }).last()
    await box.fill('qo plain hello'); await box.press('Enter') // an ordinary answered message above the run
    await expect(page.getByText('qo plain hello')).toHaveCount(2) // the echo reply is in: the Bot is idle before the slow turn starts
    await box.fill('qo slow calendar first'); await box.press('Enter')
    await box.fill('qo queued one'); await box.press('Alt+Enter')
    await box.fill('qo queued two'); await box.press('Alt+Enter')
    await expect(user('qo queued one')).toHaveClass(/queued/)
    await expect(user('qo queued two')).toHaveClass(/queued/)
    await expect(user('qo slow calendar first')).not.toHaveClass(/queued/) // the turn that is running is not the queued one
    await expect(user('qo plain hello')).not.toHaveClass(/queued/)
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(2)
    await page.screenshot({ path: `${SHOTS}/chat-queued-${AFTER}-${theme}.png` })
    // The mute is the server's flag on each entry, not client memory: a reload while they wait keeps exactly those two muted.
    await page.reload() // the app comes back on the same chat
    await expect(user('qo queued two')).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${SHOTS}/chat-reloaded-${AFTER}-${theme}.png` })
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(2)
    await expect(user('qo queued one')).toHaveClass(/queued/)
    await expect(user('qo queued two')).toHaveClass(/queued/)
    await expect(page.getByText('qo slow reply finished')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator(`${SHOWN_CHAT} .bubble.user.queued`)).toHaveCount(0, { timeout: 60_000 })
    await expect(user('qo queued one')).not.toHaveClass(/queued/)
    await page.screenshot({ path: `${SHOTS}/chat-delivered-${AFTER}-${theme}.png` })
  })
})

async function stub(page: import('@playwright/test').Page, agentId: string) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'b', costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: 0, engine: 'claude-code', state: 'running', live: true, phase: 'running', step: 'Thinking' }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    // A normal sent message, a goal and two messages held, then the server delivers the goal and the first held one.
    const events = [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true }), ev(3, { kind: 'note', text: 'Owner (queued): /goal ship it', from: 'owner' }), ev(4, { kind: 'note', text: 'Owner (queued): add a README', from: 'owner' }), ev(5, { kind: 'note', text: 'Owner (queued): add a LICENSE', from: 'owner' }), ev(6, { kind: 'queue', count: 1, state: 'sent' }), ev(7, { kind: 'queue', count: 1, state: 'sent' })]
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      const s = { ...base, id: 'm1', title: 'Held run', queued: 1 }
      if (p === '/api/claude-code/sessions') return json([s])
      if (p === '/api/claude-code/sessions/m1') return json(s)
      if (p === '/api/claude-code/sessions/m1/events') return json(events)
      return orig(input, init)
    }
  }, { agentId })
}

test.describe('Claude Code tab', () => {
  test.beforeEach(async ({ page, env }) => { mkdirSync(SHOTS, { recursive: true }); await stub(page, env.throwaway); await page.reload() })

  test('each held message is muted until its own delivery; the goal and the first held one are normal, only the last stays muted', async ({ page, env, theme }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    await page.locator('.rail').waitFor()
    await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openSessions(page)
    await page.getByTestId('sessions-panel').locator('[data-session="m1"]').click()
    const tab = page.getByTestId('code-session').last()
    await expect(tab).toBeVisible()
    const b = (t: string) => tab.locator('.ct-bubble', { hasText: t })
    await expect(b('add a LICENSE')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/code-${AFTER}-${theme}.png` })
    await expect(b('add a LICENSE')).toHaveClass(/queued/)
    for (const t of ['first task', '/goal ship it', 'add a README']) await expect(b(t)).not.toHaveClass(/queued/)
    await expect(tab.locator('.ct-bubble.queued')).toHaveCount(1)
  })
})
