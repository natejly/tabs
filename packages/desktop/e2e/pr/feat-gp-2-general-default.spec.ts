import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

const SIX = ['claude-code', 'codex-cli', 'grok-cli', 'cursor-cli', 'acp-engine', 'code-mcp']

// GP-2: a new Bot starts general. The six coding plugins are opt-in; stored Bots and the Coding template keep them.
test('a new Bot has no coding plugin, Apps says Off for new Bots, the Coding template still has it', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status}`)
    return r.json() as Promise<any>
  }
  const fresh = await call('POST', '/api/agents', { name: 'General', instructions: 'x' })
  for (const id of SIX) expect(fresh.plugins).not.toContain(id)
  expect(fresh.plugins).toContain('memory')
  const coding = await call('POST', '/api/agents', { name: 'Coder', instructions: 'x', plugins: ['memory', 'web', 'files', 'code', 'claude-code'] })
  expect(coding.plugins).toContain('claude-code')

  const rows = (await call('GET', '/api/apps')) as { id: string; defaultOn?: boolean }[]
  expect(rows.find((r) => r.id === 'claude-code')?.defaultOn).toBe(false)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page)
  await openSettingsPage(page, 'Engines & Macs')
  const card = page.locator('.app-card').filter({ has: page.locator('strong', { hasText: /^Claude Code$/ }) })
  await expect(card.locator('.badge', { hasText: 'Off for new Bots' })).toBeVisible({ timeout: 30_000 })
})
