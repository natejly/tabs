import { expect, test } from '../fixtures'

test('Session terminal defaults to Live in Settings', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Claude Code' }).click()
  const sel = page.getByRole('combobox', { name: 'Session terminal' })
  await expect(sel).toBeVisible()
  await expect(sel).toHaveValue('live')
})

test('coding session row is a fully clickable card', async ({ page, env }) => {
  await page.route('**/api/claude-code/sessions*', (r) => r.fulfill({
    json: [{ id: 's1', agentId: env.throwaway, repoId: 'r1', cwd: '/repo/wt', title: 'Add feature', prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1 }],
  }))
  await page.route('**/api/claude-code/config*', (r) => r.fulfill({
    json: { repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true },
  }))
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Coding' }).click()
  const card = page.getByTestId('coding-session')
  await expect(card).toBeVisible()
  // entire button is the hit target — no inner button wrapping only the title
  await expect(card.locator('button')).toHaveCount(0)
  // path is rendered inside the card (not as a sibling span outside a button)
  await expect(card.locator('.hint.truncate')).toBeVisible()
})

test('switching from Computer to another tab while Screen is shown works', async ({ page, env }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  const view = page.getByTestId('computer-view')
  await view.getByRole('button', { name: 'Screen' }).click()
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
  // switching to Library tab must work even with screen view open
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true')
  // Computer content is gone
  await expect(page.getByTestId('computer-view')).toHaveCount(0)
})
