import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, openBotChat, test } from '../fixtures'
import { openSessions } from '../stage'

// A queued owner message is a muted bubble with no words; once delivered it is a normal bubble. Claude Code tab (stubbed sessions) and Bot chat.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/queued-gray'

async function stub(page: import('@playwright/test').Page, agentId: string) {
  await page.addInitScript(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const base = { agentId, repoId: 'r1', cwd: '/repo', prompt: 'p', source: 'agent', model: 'claude-sonnet-4-5', branch: 'b', costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000, files: 0, engine: 'claude-code', state: 'running', live: true, phase: 'running', step: 'Thinking' }
    const sessions: Record<string, unknown> = { q1: { ...base, id: 'q1', title: 'Held run', queued: 1 }, d1: { ...base, id: 'd1', title: 'Done run', queued: 0 } }
    const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at: now - 100_000 + seq * 1000, ...e })
    const head = [ev(1, { kind: 'status', state: 'running' }), ev(2, { kind: 'note', text: 'Owner: first task', from: 'owner', first: true }), ev(3, { kind: 'note', text: 'Owner (queued): also add a README', from: 'owner' })]
    const events: Record<string, unknown[]> = { q1: head, d1: [...head, ev(4, { kind: 'queue', count: 1, state: 'delivered' })] }
    window.fetch = async (input, init) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/sessions') return json(Object.values(sessions))
      const m = /^\/api\/claude-code\/sessions\/(q1|d1)(\/.*)?$/.exec(p)
      if (m) {
        const rest = m[2] ?? ''
        if (rest === '') return json(sessions[m[1]!])
        if (rest === '/events') return json(events[m[1]!])
      }
      return orig(input, init)
    }
  }, { agentId })
}

async function open(page: import('@playwright/test').Page, env: { throwaway: string }, id: string) {
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator(`[data-session="${id}"]`).click()
  const tab = page.getByTestId('code-session').last()
  await expect(tab).toBeVisible()
  return tab
}

test.describe('Claude Code tab', () => {
  test.beforeEach(async ({ page, env }) => { mkdirSync(SHOTS, { recursive: true }); await stub(page, env.throwaway); await page.reload() })

  test('a held message is a muted bubble with no label; Send now stays', async ({ page, env, theme }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'q1')
    const b = tab.locator('.ct-bubble', { hasText: 'also add a README' })
    await expect(b).toHaveClass(/queued/)
    await expect(b).toHaveAttribute('aria-label', 'Waiting to send')
    await expect(tab.getByText(/Queued|goes in|goes out|after the current step/i)).toHaveCount(0)
    await expect(tab.getByTestId('ct-send-now')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/code-queued-${theme}.png` })
  })

  test('once the server delivers it the bubble is normal', async ({ page, env, theme }, info) => {
    info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
    const tab = await open(page, env, 'd1')
    const b = tab.locator('.ct-bubble', { hasText: 'also add a README' })
    await expect(b).toBeVisible()
    await expect(b).not.toHaveClass(/queued/)
    await expect(b).not.toHaveAttribute('aria-label', /.+/)
    await expect(tab.getByText(/Queued|goes in/i)).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/code-delivered-${theme}.png` })
  })
})

test.describe('Bot chat', () => {
  let before = ''
  test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'qg-slow': { match: 'qg slow calendar', tool: 'calendar_list', input: {}, holdMs: 6000 } }, null, 2)); mkdirSync(SHOTS, { recursive: true }) })
  test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

  test('a queued send is muted without a label until the Bot answers, then normal', async ({ page, theme }) => {
    test.setTimeout(60_000)
    // The server really starts the turn; the response is rewritten to say "queued" so the client path is the one a busy Bot takes.
    await page.route('**/api/sendPrompt', async (route) => { const r = await route.fetch(); const j = await r.json(); await route.fulfill({ response: r, json: { ...j, mode: 'queued' } }) })
    await openBotChat(page, 'Bot 11')
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('qg slow calendar'); await box.press('Enter')
    const bubble = page.locator('.bubble.user', { hasText: 'qg slow calendar' }).last()
    await expect(bubble).toHaveClass(/queued/)
    await expect(bubble).toHaveAttribute('aria-label', 'Waiting to send')
    await expect(page.getByText(/^Queued$/)).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/chat-queued-${theme}.png` })
    await expect(bubble).not.toHaveClass(/queued/, { timeout: 40_000 })
    await page.screenshot({ path: `${SHOTS}/chat-delivered-${theme}.png` })
  })
})
