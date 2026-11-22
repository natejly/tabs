import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

// The worker's page is shared: leave Dev mode off, or later specs (the bubbles in dark-bubble-wizard, which only 'auto' shows outside Dev mode) run in it.
test.afterEach(async ({ page }) => { await page.evaluate(() => (window as unknown as { desktop?: { setDevMode?(v: boolean): Promise<unknown> } }).desktop?.setDevMode?.(false)).catch(() => {}) })

async function openComputer(page: import('@playwright/test').Page, id: string) {
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
  await openStagePanel(page, 'Details')
  await openStagePanel(page, 'Computer')
}

test('Computer opens with the live screen on top and one Sessions list below', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await openComputer(page, env.throwaway)
  await expect(page.getByRole('region', { name: 'Live screen' })).toBeVisible()
  await expect(page.getByTestId('computer-view')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Terminal sessions' })).toHaveCount(0)
})

// The Computer tab no longer lists coding terminals (no tab, Detach or Take control: thin-coding moved them to the card's Log in the side viewer), so this opens a live interactive session's Log.
test('typing into a live interactive Claude Code log sends input directly', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(true)) // the Terminal view is Dev mode only; the page reads it at load
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.evaluate(({ agentId, sessionId }) => {
    window.WebSocket = class { onerror?: () => void; constructor() { setTimeout(() => this.onerror?.()) } close() {} } as never // the pty stream is down: poll
    const w = window as unknown as { __sent: string[] }
    w.__sent = []
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const data = { sessionId: 's-live', title: 'refactor', repo: 'api', branch: 'cc/live', state: 'running', live: true, phase: 'running', step: 'Editing', files: [], filesCount: 0, costUsd: 0.1, turns: 1, startedAt: Date.now() - 60_000 }
    const session = { id: 's-live', agentId, repoId: 'r1', cwd: '/repo', title: 'refactor', prompt: 'p', source: 'agent', sdkSessionId: 'sdk-1', state: 'running', live: true, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: Date.now() - 60_000 }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'live-1', agentId, sessionId, createdAt: Date.now(), body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding "refactor"', data } }] })
      if (path === '/api/coding/terminals') return json([{ id: 's-live', agentId, cli: 'Claude Code', title: 'refactor', startedAt: 1, live: true, interactive: true }])
      if (path === '/api/coding/terminals/s-live/term') return json({ text: '', next: 0, reset: false, source: 'pty' })
      if (path === '/api/coding/terminals/s-live/resize') return json({ ok: true })
      if (path === '/api/coding/terminals/s-live/input') { w.__sent.push(typeof init?.body === 'string' ? init.body : ''); return json({ ok: true }) }
      if (path.endsWith('/events')) return json([]) // the session tab's transcript
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-live') return json(session)
      if (path === '/api/claude-code/sessions/s-live/term') return json({ text: '', next: 0, reset: false, source: 'pty' })
      return orig(input, init)
    }
  }, { agentId: env.throwaway, sessionId })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await page.locator('.top-rail [data-pin="sessions"]').click()
  await page.getByTestId('sessions-panel').locator('[data-session="s-live"]').click()
  await page.getByTestId('code-session').locator('.ct-head').click(); await page.keyboard.press('ControlOrMeta+Shift+KeyJ') // the Terminal button is gone (#1132): the Dev mode key opens it
  await page.locator('.stage-item[data-kind="codeview"]').getByTestId('code-term').click()
  await page.keyboard.type('y')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.join(''))).toContain('y')
})
