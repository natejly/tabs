import type { Page } from '@playwright/test'
import { expect, test, deleteBotsItCreates } from '../fixtures'
import { openNewTab, openSessions } from '../stage'

// Switching back to a coding session tab shows it where it was left (the bottom when following), with no visible scroll animation.
deleteBotsItCreates()

const stub = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', effort: 'high', branch: 'main', state: 'idle', live: false, step: '', phase: 'no_changes', files: [], costUsd: 0.34, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 200_000 }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: 'main', state: 'idle', live: false, phase: 'no_changes', files: [], filesCount: 0, costUsd: 0.34, turns: 2, startedAt: now - 200_000 }
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') { // paged like the server (500) and slow like a real one: a remount that refetches shows the transcript growing
      const after = Number(u.searchParams.get('after') ?? 0)
      await new Promise((r) => setTimeout(r, 250))
      return json(Array.from({ length: 1200 }, (_, i) => ({ seq: i + 1, at: now - 5000 + i, kind: 'text', text: `Looking at the scheduler now, step ${i + 1}. It reads a few more files before it decides.` })).filter((e) => e.seq > after).slice(0, 500))
    }
    return orig(input, init)
  }
}, { agentId, sessionId })

test('coding transcript: switching back to the tab shows it in place, never animating', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const code = page.getByTestId('ct-composer')
  await expect(code).toBeVisible()
  const sc = page.locator('.ct-scroll')
  const dist = () => sc.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)
  await expect.poll(() => sc.evaluate((e) => e.scrollHeight > e.clientHeight + 200)).toBe(true)
  await expect.poll(() => sc.evaluate((e) => e.querySelectorAll('.ct-text').length), { timeout: 15_000 }).toBe(300) // the window
  await expect.poll(dist).toBeLessThan(20)
  expect(await sc.evaluate((e) => getComputedStyle(e).scrollBehavior), 'no CSS smooth scrolling').not.toBe('smooth')

  // Samples every frame from the click until settled: scrollTop of the scroller as soon as it exists.
  const sample = () => page.evaluate(() => { const w = window as unknown as { __s: { top: number; gap: number; n: number }[] }; w.__s = []; const t0 = performance.now(); const tick = () => { const e = document.querySelector('.ct-scroll'); if (e) w.__s.push({ top: e.scrollTop, gap: e.scrollHeight - e.scrollTop - e.clientHeight, n: e.querySelectorAll('.ct-text').length }); if (performance.now() - t0 < 1500) requestAnimationFrame(tick) }; requestAnimationFrame(tick) })
  const back = async () => { await page.locator('.bs-tab[data-kind="code"] .bs-body').first().click(); await expect(code).toBeVisible() }

  for (const [name, up] of [['following', false], ['scrolled up', true]] as const) {
    if (up) { await sc.evaluate((e) => { e.scrollTop = 600 }); await expect.poll(() => sc.evaluate((e) => e.scrollTop)).toBe(600) }
    await openNewTab(page)
    await expect(code).toHaveCount(0)
    await sample()
    await back()
    await page.waitForTimeout(1600)
    const s = await page.evaluate(() => (window as unknown as { __s: { top: number; gap: number; n: number }[] }).__s)
    const first = s.find((x) => x.n > 0)!
    expect(first, 'content shows').toBeTruthy()
    if (up) { expect(new Set(s.filter((x) => x.n > 0).map((x) => x.top)), 'scrolled-up position kept every frame').toEqual(new Set([600])) }
    else expect(first.gap, 'at the bottom on the first frame with content').toBeLessThan(20)
    if (!up) expect(Math.max(...s.filter((x) => x.n > 0).map((x) => x.gap)), 'never away from the bottom on any frame').toBeLessThan(20)
  }
})
