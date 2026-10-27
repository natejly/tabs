import { expect, test } from '../fixtures'

const TASK = (agentId: string) => ({ id: 'w1', agentId, kind: 'cli', title: 'Claude Code connection test', status: 'running', startedAt: Date.now() - 284000 })
const SESSION = (agentId: string) => ({ id: 's1', agentId, repoId: 'r1', cwd: '/repo/wt', title: 'Add feature', prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1 })
const CONFIG = { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true }

/** Stubs fetch before the page loads so api.tasks() picks it up at context init time. */
async function withWorker(page: import('@playwright/test').Page, agentId: string, withSession = false) {
  await page.addInitScript(({ agentId, task, session, config, withSession }) => {
    // The page is shared across tests and init scripts persist: stay inert unless this test set the flag (the fixture clears localStorage).
    if (localStorage.getItem('e2e.workerStub') !== '1') return
    const orig = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/tasks') && !url.includes('/api/tasks/')) return json([task])
      if (withSession && url.includes('/api/claude-code/sessions') && !url.includes('/sessions/')) return json([session])
      if (withSession && url.includes('/api/claude-code/config')) return json(config)
      return orig(input, init)
    }
  }, { agentId, task: TASK(agentId), session: SESSION(agentId), config: CONFIG, withSession })
  await page.evaluate(() => localStorage.setItem('e2e.workerStub', '1'))
  await page.reload()
  await page.locator('.rail').waitFor()
}

async function openDetails(page: import('@playwright/test').Page, id: string) {
  await page.locator(`.rail [data-id="${id}"]`).click() // wide rail rows are .rail-row, narrow tiles .rail-bot; both carry data-id
  await page.getByRole('button', { name: 'Show side panel' }).click()
  // Details is the default tab
}

test('running cli worker renders as a session card in Details pane', async ({ page, env }) => {
  await withWorker(page, env.throwaway)
  await openDetails(page, env.throwaway)

  const card = page.locator('.session-card').filter({ hasText: 'Claude Code connection test' })
  await expect(card).toBeVisible()
  // title is left-aligned inside the card
  await expect(card.locator('.item-title')).toHaveText('Claude Code connection test')
  // kind badge shows
  await expect(card.locator('.badge')).toHaveText('Coding')
  // running spinner is present
  await expect(card.locator('.spinner')).toBeVisible()
  // whole card is the button; no nested button
  await expect(card).toHaveRole('button')
  await expect(card.locator('button')).toHaveCount(0)
})

test('clicking a cli worker card switches to the Coding tab', async ({ page, env }) => {
  await withWorker(page, env.throwaway, true)
  await openDetails(page, env.throwaway)

  // wait for Coding tab to appear (sessions polled after pane opens)
  await expect(page.getByRole('tab', { name: 'Coding' })).toBeVisible({ timeout: 10000 })

  const card = page.locator('.session-card').filter({ hasText: 'Claude Code connection test' })
  await expect(card).toBeVisible()
  await card.click()

  await expect(page.getByRole('tab', { name: 'Coding' })).toHaveAttribute('aria-selected', 'true')
})
