import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The tab's git header (#1072) asks for /git, which these stubbed sessions do not serve: that 404 is expected.
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) })

// PR 1.6: a coding session is a `code` tab (the attached terminal): the owner can always type (co-input), header with Stop and Open in editor, and the chat card's Open.
// The session, its terminal and the stop route are STUBBED at fetch (no real claude, no PTY); the pty stream is down, so the tab polls.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/feat-code-tab'

test('the card’s Open shows the session as a tab the owner can type into at once (co-input); Stop stops it', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true)) // the Terminal view is Dev mode only
  await page.reload() // the page reads Dev mode at load
  await page.locator('.rail').waitFor()
  await page.evaluate(({ agentId, sessionId }) => {
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never
    const w = window as unknown as { __sent: string[]; __stops: number }
    w.__sent = []; w.__stops = 0
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const data = { sessionId: 's-live', title: 'refactor', repo: 'api', branch: 'cc/live', state: 'running', live: true, phase: 'running', step: 'Editing', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: Date.now() - 60_000 }
    const session = { id: 's-live', agentId, repoId: 'r1', cwd: '/repo', title: 'refactor', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'running', live: true, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000 }
    const screen = 'Claude Code\r\n\r\n> refactor the paging code\r\n\r\n  Reading src/pager.ts\r\n  Editing src/pager.ts\r\n'
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'live-1', agentId, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "refactor"', data } }] })
      if (path === '/api/coding/terminals') return json([{ id: 's-live', agentId, cli: 'Claude Code', title: 'refactor', startedAt: 1, live: true, interactive: true }])
      if (path === '/api/coding/terminals/s-live/term') return json({ text: screen, next: screen.length, reset: false, source: 'pty' })
      if (path === '/api/coding/terminals/s-live/resize') return json({ ok: true })
      if (path === '/api/coding/terminals/s-live/input') { w.__sent.push(typeof init?.body === 'string' ? init.body : ''); return json({ ok: true }) }
      if (path.endsWith('/events')) return json([]) // the session tab's transcript
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-live') return json(session)
      if (path === '/api/claude-code/sessions/s-live/interrupt') { w.__stops++; return json({ ok: true }) } // /stop stops the turn (interrupt); /end ends the session (#1172)
      if (path === '/api/claude-code/sessions/s-live/term') return json({ text: screen, next: screen.length, reset: false, source: 'pty' })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-live"]').click()
  await expect(page.getByTestId('code-session')).toBeVisible()
  await page.getByTestId('code-session').getByLabel('Message to the session').focus()
  await page.keyboard.press('ControlOrMeta+Shift+KeyJ') // the terminal is the session tab's Terminal view (Dev mode): its key, no header button
  const head = page.getByTestId('code-session')
  const tab = page.locator('.stage-item[data-kind="codeview"]:not(.kept)')
  const sent = () => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.join(''))
  await expect(tab.getByTestId('code-tab')).toHaveCount(0) // the legacy terminal tab is gone
  await expect(tab.getByRole('button', { name: 'Take over' })).toHaveCount(0)
  await expect.poll(() => tab.locator('.xterm-rows').innerText()).toContain('refactor the paging code')
  await expect(head.getByRole('button', { name: /Take over|^Hand to / })).toHaveCount(0)
  for (const n of ['Stop', 'Open in editor', 'More actions']) await expect(head.locator('.ct-head').getByRole('button', { name: n, exact: true })).toHaveCount(0) // no button slop in the header: Stop lives in the composer while a turn runs (#1172)

  // No take over first: the owner's keys reach the session straight away.
  await tab.getByTestId('code-term').click()
  await page.keyboard.type('y')
  await expect.poll(sent).toContain('y')
  await mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: `${SHOTS}/code-tab-typing.png` })

  await head.getByLabel('Message to the session').fill('/stop')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter') // the menu is open on /stop: the first Enter runs it, a second finds nothing left to do
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stops: number }).__stops)).toBe(1)
})
