import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessions } from '../stage'

/** The owner sets the permissions of any coding session, also one a Bot started and one whose Bot has Skip permissions on (the server's part: claude-code/ownerstart.test.ts). The session is stubbed at fetch. */
test.use({ keys: false })
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }, { type: 'allow-console-error', description: 'not found' }) })

test('a session a Bot started takes every permission mode from its own menu, up and down', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json()
  const agents = await call('GET', '/api/agents') as { id: string }[]
  const agentId = env.throwaway ?? agents[0]!.id
  await call('PATCH', `/api/agents/${agentId}`, { skipPermissions: true })
  try {
    await page.addInitScript((agentId) => {
      const orig = window.fetch.bind(window), now = Date.now()
      const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
      const s: Record<string, unknown> = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Add a greeting helper', prompt: 'p', source: 'agent', origin: 'agent', model: 'claude-opus-5-6', branch: 'cc/s1', state: 'idle', live: true, files: [], costUsd: 0, turns: 1, createdAt: now, startedAt: now }
      const w = window as unknown as { __modes: string[] }
      w.__modes = []
      window.fetch = async (input: any, init?: any) => {
        const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
        if (p === '/api/claude-code/sessions' && (init?.method ?? 'GET') === 'GET') return json([s])
        if (p === '/api/claude-code/sessions/s1') return json(s)
        if (p === '/api/claude-code/sessions/s1/events') return json([])
        if (p === '/api/claude-code/sessions/s1/mode') {
          const { mode } = JSON.parse(init.body); w.__modes.push(mode); s.startMode = mode
          if (mode === 'skip') delete s.ownerMode; else s.ownerMode = true
          return json({ startMode: mode })
        }
        if (p.startsWith('/api/claude-code/sessions/s1/')) return json({ error: 'not found' }, 404)
        return orig(input, init)
      }
    }, agentId)
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(1).click()
    if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
    await openSessions(page)
    await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
    const chip = page.getByTestId('code-session').getByRole('button', { name: /^Permission: / })
    await expect(chip).toHaveAccessibleName('Permission: Full access') // its Bot skips permissions
    await chip.click()
    const menu = page.getByRole('menu', { name: 'Permissions' })
    await expect(menu.locator('[role^="menuitem"]')).toHaveCount(4)
    await expect(menu.locator('[role^="menuitem"][aria-disabled="true"], [role^="menuitem"]:disabled')).toHaveCount(0)
    mkdirSync(shotPath('owner-session-permissions'), { recursive: true })
    await page.screenshot({ path: shotPath('owner-session-permissions', 'menu.png') })
    await menu.getByText('Supervised', { exact: true }).click()
    await expect(chip).toHaveAccessibleName('Permission: Supervised')
    await chip.click()
    await menu.getByText('Full access', { exact: true }).click()
    const dlg = page.getByRole('alertdialog')
    await expect(dlg).toContainText('Turn on Full access?')
    await dlg.getByRole('button', { name: 'Turn on Full access' }).click()
    await expect(chip).toHaveAccessibleName('Permission: Full access')
    expect(await page.evaluate(() => (window as unknown as { __modes: string[] }).__modes)).toEqual(['ask', 'skip'])
  } finally { await call('PATCH', `/api/agents/${agentId}`, { skipPermissions: false }) }
})
