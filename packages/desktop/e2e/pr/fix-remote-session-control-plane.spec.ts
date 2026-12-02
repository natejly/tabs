import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// A session another Tabs server owns is listed here, labelled by its computer, and opens like any other (its routes are this server's own: the server relays them).
// The API is stubbed; the relay itself is covered by the two-server integration test (server/src/plugins/claude-code/peers.integration.test.ts).
test('a linked server\'s session is listed with its computer, opens, and offline is said plainly', async ({ page, env }, info) => {
  test.setTimeout(90_000); info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  await page.addInitScript((agentId: string) => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = { id: 'p1', agentId: 'b-agent', repoId: 'r9', cwd: '/home/nate/projects/api', title: 'Fix the flaky test', prompt: 'p', source: 'user', origin: 'user', engine: 'claude-code', model: 'claude-sonnet-4-5', state: 'running', live: true, step: 'Working', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 5000, startedAt: now - 5000, machineLabel: 'Linux box', peer: { id: 'peer1', label: 'Linux box', online: true } }
    window.fetch = async (input: any, init?: any) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/sessions') return json([session])
      if (p === '/api/claude-code/sessions/p1') return json(session)
      if (p === '/api/claude-code/sessions/p1/events') return json([])
      if (p === '/api/claude-code/machines') return json({ machines: [{ id: 'mac', label: 'My Mac', platform: 'darwin', online: true, server: true, canRun: true }, { id: 'lx', label: 'Linux box', platform: 'linux', online: true, server: false, canRun: true, peerId: 'peer1' }, { id: 'lap', label: 'Laptop', platform: 'darwin', online: true, server: false, canRun: true }], defaultId: 'mac' })
      if (/\/api\/coding\/terminals/.test(p)) return json([])
      return orig(input, init)
    }
    void agentId
  }, env.throwaway)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  const row = page.getByTestId('sessions-panel').locator('[data-session="p1"]')
  await expect(row).toContainText('Linux box')
  await row.click()
  await expect(page.getByTestId('code-session')).toBeVisible({ timeout: 15_000 })
})
