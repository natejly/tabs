import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The worker's page is shared: leave Dev mode off for later specs.
test.afterEach(async ({ page }) => { await page.evaluate(() => (window as unknown as { desktop?: { setDevMode?(v: boolean): Promise<unknown> } }).desktop?.setDevMode?.(false)).catch(() => {}) })

// FitAddon sizes the grid from the host's computed size minus only .xterm's padding, so host padding under border-box made the pty rows/cols too big: the last row and right edge were clipped.
test('the terminal grid fits inside its host at any size, with an inner margin', async ({ page, env }) => {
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
      if (path.endsWith('/shells') && (init?.method ?? 'GET') === 'GET') return json([])
      if (path.endsWith('/shells')) return json({ id: 'sh1', kind: 'shell', title: 'Shell', startedAt: 1, live: true })
      if (path.includes('/shells/sh1/term')) return json({ text: '', next: 0, reset: false, source: 'pty' })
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
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-live"]').click()
  await page.getByTestId('code-session').locator('.ct-head').click(); await page.getByTestId('ct-dock-toggle').click()
  const sel = '[data-testid="ct-dock-term"] [data-testid="code-term"]'
  const host = page.locator(sel)
  await host.waitFor()
  for (const [w, h, dock] of [[1400, 900, 260], [1213, 777, 277], [1100, 641, 301]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.evaluate((px) => { (document.querySelector('[data-testid="ct-dock"]') as HTMLElement).style.height = `${px}px` }, dock) // not a multiple of the cell height
    await expect(async () => {
      const m = await page.evaluate((q) => {
        const hostEl = document.querySelector(q) as HTMLElement
        const screen = hostEl.querySelector('.xterm-screen') as HTMLElement
        const hb = hostEl.getBoundingClientRect(); const sb = screen.getBoundingClientRect()
        return { hostH: hb.height, hostW: hb.width, screenH: sb.height, screenW: sb.width, top: sb.top - hb.top, left: sb.left - hb.left, bottom: hb.bottom - sb.bottom, right: hb.right - sb.right }
      }, sel)
      console.log(`${w}x${h} dock ${dock}`, JSON.stringify(m))
      expect(m.screenH).toBeGreaterThan(0)
      expect(m.bottom).toBeGreaterThanOrEqual(0)
      expect(m.right).toBeGreaterThanOrEqual(0)
      expect(m.left).toBeGreaterThanOrEqual(8)
      expect(m.top).toBeGreaterThanOrEqual(8)
      expect(m.bottom).toBeLessThan(8 + 24) // refitted: under one row of slack besides the padding
    }).toPass({ timeout: 5000 })
  }
})
