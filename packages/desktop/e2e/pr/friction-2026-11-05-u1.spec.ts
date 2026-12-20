import { expect, test, SHOWN_CHAT } from '../fixtures'

// state is 'active' because that is what widgetPoster writes for deliver (it has no actions to close it); a 'done' card would render disabled.
// A Bot's `deliver` shows the Delivered card in chat with Dev mode off (default); nothing opens by itself.
test('computer.delivered (old stored type) is a card: the row opens the file in the side panel; Save as, Reveal sit on the row', async ({ page, env }) => {
  const api = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
  const name = 'delivered-u1.md'
  const file = await api('POST', '/api/files', { agentId: env.throwaway, name, text: '# Delivered u1\n\nHello from the Bot.' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = [{
    seq: 1, updatedSeq: 1, entryId: 'u1d', agentId: env.throwaway, sessionId, createdAt: Date.now(),
    body: { kind: 'widget', pluginId: 'computer', type: 'computer.delivered', state: 'active', fallback: 'fallback delivered u1', data: { files: [{ id: file.id, name, size: 36, kind: 'md', version: file.version }] } },
  }]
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

  const card = page.locator(`${SHOWN_CHAT} .wg-card`, { hasText: 'Delivered' })
  await expect(card).toBeVisible()
  await expect(card.locator('.wg-name')).toHaveText(name)
  for (const b of [/Save .* as/, /Reveal/]) await expect(card.getByRole('button', { name: b })).toHaveCount(1)
  await expect(page.getByText('fallback delivered u1')).toHaveCount(0)

  const panel = page.getByRole('group', { name: / (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file opens as a workbench tab pane; only rendered once something is open
  await expect(panel).toHaveCount(0)
  await card.locator('.wg-df-open').click()
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('Hello from the Bot.')
})
