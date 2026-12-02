import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessions } from '../stage'

// The coding composer's context ring shows the same hover breakdown as a Bot's: percent, tokens and Claude Code's own /context categories.
test.beforeEach(({}, info) => {
  test.skip(!['small-dark', 'small-light'].includes(info.project.name), 'two projects are enough (this display is smaller than the large window)')
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
})

const stub = (page: Page, agentId: string) => page.addInitScript(({ agentId }) => {
  const orig = window.fetch.bind(window)
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
  const now = Date.now()
  const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo', title: 'Survey map', prompt: 'p', source: 'agent', engine: 'claude-code', state: 'idle', live: true, phase: 'ready', files: [], costUsd: 0.3, turns: 2, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, context: { pct: 42.4, tokens: 84_000, max: 200_000, breakdown: [{ label: 'Messages', tokens: 60_000 }, { label: 'System tools', tokens: 24_000 }] }, createdAt: now - 200_000 }
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const p = u.pathname
    if (p === '/api/claude-code/sessions') return json([session])
    if (p === '/api/claude-code/sessions/s1') return json(session)
    if (p === '/api/claude-code/sessions/s1/events') return json([])
    return orig(input, init)
  }
}, { agentId })

test('hovering the coding context ring shows the breakdown; a press pins it, Escape closes it', async ({ page, env }) => {
  await stub(page, env.throwaway)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const code = page.getByTestId('ct-composer')
  const ring = code.locator('.ctx-btn')
  const pop = code.getByRole('dialog', { name: 'Context breakdown' })
  await expect(ring).toBeVisible({ timeout: 15_000 })
  await expect(pop).toHaveCount(0)
  await ring.hover()
  await expect(pop).toContainText('Context 42% full')
  await expect(pop).toContainText('84,000 / 200,000 tokens')
  await expect(pop.locator('.ctx-list li')).toHaveCount(2)
  await expect(pop).toContainText('Messages')
  await page.getByTestId('code-session').locator('.ct-head').hover()
  await expect(pop).toHaveCount(0) // hover alone: it folds when the pointer leaves
  await ring.click()
  await page.getByTestId('code-session').locator('.ct-head').hover()
  await expect(pop).toBeVisible() // pinned
  await ring.press('Escape')
  await expect(pop).toHaveCount(0)
})
