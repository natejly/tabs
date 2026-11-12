import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The daily brief is a seeded routine on the main Bot only: one row there, none on other Bots, same controls as any routine.
test('the Daily brief routine is on the main Bot, not on other Bots, and has the normal controls', async ({ page, env, boot }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const get = async <T,>(path: string) => (await (await fetch(`${env.url}${path}`, { headers: h })).json()) as T
  const agents = await get<{ id: string; name: string; isMain?: boolean }[]>('/api/agents')
  const main = agents.find((a) => a.isMain)!
  const mine = await get<{ id: string; name: string; state: string; trigger: { cron?: string } }[]>(`/api/routines?agentId=${main.id}`)
  expect(mine.filter((r) => r.name === 'Daily brief')).toHaveLength(1)
  expect(mine[0]!.trigger.cron).toBe('0 8 * * *')
  expect(await get<unknown[]>(`/api/routines?agentId=${env.throwaway}`)).toEqual([])
  const all = await get<{ name: string; agentId: string }[]>('/api/routines')
  expect(all.filter((r) => r.name === 'Daily brief').map((r) => r.agentId)).toEqual([main.id])

  await boot()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Routines')
  const row = page.locator(`#routine-${mine.find((r) => r.name === 'Daily brief')!.id}`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Daily brief')
  await expect(row).toContainText(main.name)
  await expect(row.getByRole('switch', { name: 'Pause Daily brief' })).toBeVisible()
  await expect(page.locator('.routine-item', { hasText: 'Daily brief' })).toHaveCount(1)
  // The Notifications page keeps only the meeting cards; the old morning-briefing card is gone.
  await openSettingsPage(page, 'Notifications')
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Morning briefing', exact: true })).toHaveCount(0)
})
