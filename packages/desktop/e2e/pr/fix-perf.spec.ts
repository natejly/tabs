import { expect, test } from '../fixtures'

// Stale-while-revalidate: a revisited chat and file tree draw from cache while the refetch is still in flight.
const SLOW = 4000
const stall = (page: import('@playwright/test').Page, glob: string) => page.route(glob, async (r) => { await new Promise((res) => setTimeout(res, SLOW)); await r.continue().catch(() => {}) })

test('revisiting a chat shows its messages before the transcript refetch lands', async ({ page, env }) => {
  const bots = (await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json()) as { id: string; name: string }[] | { agents: { id: string; name: string }[] }
  const list = Array.isArray(bots) ? bots : bots.agents
  const bot = list.find((a) => a.name === 'Bot 02')!
  await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: bot.id, messageId: 'perf-1', text: 'perf cache marker' }) })
  const rail = page.locator('.rail')
  await rail.getByRole('button', { name: 'Bot 02' }).click()
  await expect(page.getByText('perf cache marker').first()).toBeVisible()
  await rail.getByRole('button', { name: 'Bot 05' }).click()
  await page.waitForTimeout(300) // let the cache write settle
  await stall(page, '**/api/agents/*/transcript**')
  await rail.getByRole('button', { name: 'Bot 02' }).click()
  await expect(page.getByText('perf cache marker').first()).toBeVisible({ timeout: 1500 })
  await expect(page.locator('.skeleton, [class*="skeleton"]')).toHaveCount(0)
})

test('reopening the Bot panel Library after leaving the chat shows files before the refetch lands', async ({ page }) => {
  const open = async () => {
    await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
    const pane = page.locator('.right-pane')
    if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
    await pane.getByRole('tab', { name: 'Library' }).click()
    return pane
  }
  await expect((await open()).getByRole('button', { name: 'notes.md', exact: true })).toBeVisible()
  await page.locator('.rail').getByRole('button', { name: 'Bot 05' }).click()
  await stall(page, '**/api/files/tree**')
  await expect((await open()).getByRole('button', { name: 'notes.md', exact: true })).toBeVisible({ timeout: 1500 })
})
