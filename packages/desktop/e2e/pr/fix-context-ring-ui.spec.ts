import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The composer's context dial must be one ring: a conic fill lying on its track, with the hole cut by a mask (not a painted disc over translucent glass).
test('the coding composer context ring is a masked conic donut', async ({ page, env }) => {
  await page.evaluate(({ agentId }) => {
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = {
      id: 's-ring', agentId, repoId: 'r1', cwd: '/repo', title: 'ring', prompt: 'p', source: 'user', origin: 'user', bots: [], sdkSessionId: 'sdk-1', state: 'running', live: true, step: 'Thinking', phase: 'running',
      files: [], costUsd: 0, turns: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, createdAt: now, startedAt: now,
      ccMode: 'default', context: { pct: 42, tokens: 84000, max: 200000 },
    }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-ring') return json(session)
      if (path === '/api/claude-code/sessions/s-ring/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      if (path === '/api/claude-code/sessions/s-ring/events') return json([])
      if (path.startsWith('/api/claude-code/sessions/s-ring/')) return json(null)
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-ring"]').click()
  const ring = page.getByTestId('code-session').locator('.ctx-ring')
  await expect(ring).toBeVisible()
  const st = await ring.evaluate((el) => { const c = getComputedStyle(el); return { bg: c.backgroundImage, mask: c.maskImage || c.webkitMaskImage, w: c.width, h: c.height, after: getComputedStyle(el, '::after').content } })
  expect(st.bg).toContain('conic-gradient')
  expect(st.mask).toContain('radial-gradient')
  expect(st.w).toBe(st.h)
  expect(st.after).toBe('none')
  await ring.screenshot({ path: test.info().outputPath('ring.png') })
})
