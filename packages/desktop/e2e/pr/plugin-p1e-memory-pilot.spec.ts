import { expect, test } from '../fixtures'

const H = (env: { token: string }) => ({ authorization: `Bearer ${env.token}` })

// Retrieval declares `rerank` in its manifest; Context renders it from the schema and the server mirrors the flat key.
test('Context rerank switch (schema-rendered) toggles and persists to plugins.retrieval and the flat key', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Context', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Rerank search results' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => {
    const s = await (await fetch(`${env.url}/api/settings`, { headers: H(env) })).json() as { rerank?: boolean; plugins?: { retrieval?: { rerank?: boolean } } }
    return [s.rerank, s.plugins?.retrieval?.rerank]
  }).toEqual([true, true])
})

// Tool cards resolve their icon from the plugin module before any plugin list loads: memory_* stays the brain mark.
test('a memory_recall tool card shows the brain icon', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: H(env) })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = [{ seq: 1000, updatedSeq: 1000, entryId: 'mp1', agentId: env.throwaway, sessionId, createdAt: Date.now(), body: { kind: 'tool_call', toolUseId: 't1', name: 'memory_recall', input: { query: 'tea' }, status: 'done', output: 'none', startedAt: Date.now(), endedAt: Date.now() } }]
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const m = url.match(/\/api\/agents\/([^/]+)\/transcript(?:\?.*sessionId=([^&]+))?/) // whichever Bot the rail opens: the first load of the page is what the stub answers
      if (m) return new Response(JSON.stringify({ entries: entries.map((e) => ({ ...e, agentId: m[1], sessionId: m[2] ?? e.sessionId })) }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: env.throwaway, entries })
  await page.evaluate(() => window.desktop.setDevMode(true)) // plain mode shows no tool cards (the page fixture resets Dev mode per test)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${env.throwaway}"]`).click()
  await expect(page.locator('.tool-ico svg path').first()).toHaveAttribute('d', /^M8 13\.5V3M5\.5 3\.5/)
})
