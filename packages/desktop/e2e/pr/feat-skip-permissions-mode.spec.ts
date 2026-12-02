import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openSessions } from '../stage'

// Claude Code bypass-permissions mode: the owner's switch (off by default, saved by the owner-only config route) and the red Bypass badge on a session that runs in it.

test('the "Allow bypass-permissions coding sessions" switch is off by default and saves on', async ({ page }) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), true)
  await page.reload()
  await page.locator('.rail').waitFor()
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Apps')
    await page.getByRole('button', { name: /Claude Code/ }).click()
    return page.getByRole('combobox', { name: 'Allow bypass-permissions coding sessions' })
  }
  let sel = await open()
  await expect(sel).toBeVisible()
  await expect(sel).toHaveValue('off')
  await sel.selectOption('on')
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await page.locator('.rail').waitFor()
  sel = await open()
  await expect(sel).toHaveValue('on')
  await sel.selectOption('off') // leave the shared test server as it was
  await page.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
})

type Post = { path: string; body: unknown }
const posts = (page: import('@playwright/test').Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __posts: Post[] }).__posts.map((p) => `${p.path.split('/').pop()}:${JSON.stringify(p.body)}`))

test('a bypass session shows the red Bypass badge, and with the switch on the mode menu offers it', async ({ page, env }) => {
  await page.evaluate(({ agentId }) => {
    const w = window as unknown as { __posts: Post[] }
    w.__posts = []
    const orig = window.fetch.bind(window)
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const session = {
      id: 's-bp', agentId, repoId: 'r1', cwd: '/repo', title: 'bypass check', prompt: 'p', source: 'user', origin: 'user', bots: [], // owner-origin like close-all's stub: a running Bot session also lists on the New tab and re-renders it under the helper's click sdkSessionId: 'sdk-1', state: 'running', live: true, step: 'Thinking', phase: 'running',
      files: [], costUsd: 0.01, turns: 1, tokens: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0 }, createdAt: now, startedAt: now,
      ccMode: 'default', bypassPermissions: true,
    }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, location.href).pathname
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method !== 'GET' && path.startsWith('/api/claude-code/sessions/s-bp/')) {
        w.__posts.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
        return json(path.endsWith('/control') ? { ok: true, applied: 'now' } : { ok: true })
      }
      if (path === '/api/claude-code/config' && method === 'GET') { const r = await orig(input, init); return json({ ...(await r.json()), allowBypass: true }) }
      if (path === '/api/claude-code/sessions') return json([session])
      if (path === '/api/claude-code/sessions/s-bp') return json(session)
      if (path === '/api/claude-code/sessions/s-bp/caps') return json({ models: [], outputStyles: ['default'], mcp: [], commands: [], agents: [], from: 'session', at: now })
      if (path === '/api/claude-code/sessions/s-bp/events/stream') return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      if (path === '/api/claude-code/sessions/s-bp/events') return json([])
      if (path === '/api/claude-code/sessions/s-bp/rewind-points') return json({ points: [] }) // an owner session's transcript loads these
      if (path.startsWith('/api/claude-code/sessions/s-bp/')) return json(null)
      return orig(input, init)
    }
  }, { agentId: env.throwaway })
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s-bp"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab.getByTestId('ct-bypass')).toHaveText('Bypass')
  await expect(tab.getByTestId('ct-cc')).toHaveAttribute('data-mode', 'bypassPermissions')
  await expect(tab.getByTestId('ct-cc')).toContainText('Bypass permissions')

  await tab.getByTestId('ct-cc').click()
  await page.getByRole('menuitem', { name: /^Mode/ }).click()
  const modes = page.getByRole('menu', { name: /^Mode/ })
  await expect(modes.locator('[role^=menuitem]', { hasText: 'Bypass permissions' })).toBeVisible()
  await modes.locator('[role^=menuitem]', { hasText: 'Normal' }).click()
  await expect.poll(() => posts(page)).toContain('control:{"op":"mode","value":"default"}')
})
