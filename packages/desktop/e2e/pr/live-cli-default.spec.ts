import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Session terminal defaults to Live in Settings', async ({ page }) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), true)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Claude Code/ }).click()
  const sel = page.getByRole('combobox', { name: 'Session terminal' })
  await expect(sel).toBeVisible()
  await expect(sel).toHaveValue('live')
})

test('coding session row is a fully clickable card', async ({ page, env }) => {
  await page.evaluate((agentId) => {
    const orig = window.fetch.bind(window)
    const session = { id: 's1', agentId, repoId: 'r1', cwd: '/repo/wt', title: 'Add feature', prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1 }
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.includes('/api/claude-code/sessions') && !url.includes('/sessions/')) return json([session])
      if (url.includes('/api/claude-code/config')) return json({ repos: [{ id: 'r1', path: '/repo', label: 'repo', base: 'origin/main' }], maxBudgetUsd: 10, idleCloseMin: 30, auth: 'cli', interactive: true })
      return orig(input, init)
    }
  }, env.throwaway)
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
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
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
