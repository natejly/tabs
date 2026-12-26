import type { Locator, Page } from '@playwright/test'
import { expect, test, deleteBotsItCreates } from '../fixtures'
import { openSessions } from '../stage'

// Skip permissions is red (--bad) on the Bot composer; a coding session in Full access wears a calmer warning badge (--warn).
deleteBotsItCreates()

const stubSkipSession = (page: Page, agentId: string, sessionId: string) => page.addInitScript(({ agentId, sessionId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-opus-5-5', effort: 'high', branch: 'main', state: 'running', live: true, step: 'Running grep', phase: 'running', files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, startMode: 'skip', createdAt: now - 200_000, startedAt: now - 20_000 }
  const data = { sessionId: 's1', title: session.title, repo: 'repo', branch: 'main', state: 'running', live: true, phase: 'running', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: now - 200_000 }
  window.fetch = async (input, init) => {
    const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
    if (p === `/api/agents/${agentId}/transcript`) return json({ entries: [{ seq: 1, updatedSeq: 1, entryId: 'cp-1', agentId, sessionId, createdAt: now, body: { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', state: 'active', fallback: 'Coding', data } }] })
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json([])
    if (p === '/api/claude-code/engines') return json({ engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }] }] })
    return orig(input, init)
  }
}, { agentId, sessionId })

/** The computed colour of a token where `at` sits, resolved the way the browser does. Coding sessions have their own theme, so theirs can differ from the app's. */
const token = (at: Locator, name: string) => at.evaluate((el, name) => {
  const p = document.createElement('span'); p.style.color = `var(${name})`; el.parentElement!.append(p)
  const c = getComputedStyle(p).color; p.remove(); return c
}, name)

test('Skip permissions reads --bad on the Bot composer, Full access --warn on the coding composer', async ({ page, env, theme }) => {
  test.setTimeout(120_000)
  const dir = process.env.SKIP_RED_SHOTS
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  await page.locator('.rail').waitFor()
  const r = await fetch(`${env.url}/api/agents/${env.throwaway}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ autonomy: 'high', skipPermissions: true, autoMode: false }) })
  expect(r.ok).toBe(true)
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; currentSessionId: string }[]
  await stubSkipSession(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()

  const botPerm = page.locator('form.composer .cshell-perm.skip')
  await expect(botPerm).toBeVisible()
  const red = await token(botPerm, '--bad')
  expect(red, '--bad resolves to a colour').toMatch(/^rgb/)
  await expect(botPerm, 'Bot composer: Skip text is --bad').toHaveCSS('color', red)
  await botPerm.hover()
  await expect(botPerm, 'Bot composer: Skip text stays --bad on hover').toHaveCSS('color', red)
  if (dir) await page.screenshot({ path: `${dir}/bot-${theme}.png` })

  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const code = page.getByTestId('ct-composer')
  await expect(code).toBeVisible()
  const codePerm = code.locator('.cshell-perm.full')
  await expect(codePerm).toContainText('Full access')
  const warn = await token(codePerm, '--warn')
  await expect(codePerm, 'coding composer: Full access is --warn').toHaveCSS('color', warn)
  await codePerm.hover()
  await expect(codePerm, 'coding composer: stays --warn on hover').toHaveCSS('color', warn)
  if (dir) await page.screenshot({ path: `${dir}/coding-${theme}.png` })
})
