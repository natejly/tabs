import { expect, test, SHOWN_CHAT } from '../fixtures'

// Google's transcript rows come from plugins/google via the plugin registry: the event card stays a card, the email widget a tool line.
test('google.event renders its card and google.email stays hidden in simple chat', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const w = (n: number, type: string, data: object) => ({ seq: n, updatedSeq: n, entryId: `gp${n}`, agentId: env.throwaway, sessionId, createdAt: Date.now() + n, body: { kind: 'widget', pluginId: 'google', type, data, fallback: `fallback ${type}`, state: 'active' } })
  const entries = [
    w(1, 'google.event', { event: { id: 'e1', title: 'Pilot sync', start: '2026-11-03T10:00:00-05:00', end: '2026-11-03T10:30:00-05:00', allDay: false } }),
    w(2, 'google.email', { emails: [] }),
  ]
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: env.throwaway, entries })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.locator(`${SHOWN_CHAT} .wg-card`).first()).toBeVisible()
  await expect(page.getByText('fallback google.email')).toHaveCount(0)
})
