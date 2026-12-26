import { test, expect, openBotChat } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'
import { openStagePanel } from '../stage'

// The daily brief is a seeded routine on the main Bot only: one row there, none on other Bots, same controls as any routine.
test('the Daily brief routine is on the main Bot, not on other Bots, and has the normal controls', async ({ page, env, boot }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const get = async <T,>(path: string) => (await (await fetch(`${env.url}${path}`, { headers: h })).json()) as T
  const agents = await get<{ id: string; name: string; isMain?: boolean }[]>('/api/agents')
  const main = agents.find((a) => a.isMain)!
  const mine = await get<{ id: string; name: string; state: string; trigger: { cron?: string } }[]>(`/api/routines?agentId=${main.id}`)
  expect(mine.filter((r) => r.name === 'Daily brief')).toHaveLength(1)
  expect(mine[0]!.trigger.cron).toBe('0 8 * * *')
  expect((await get<{ name: string }[]>(`/api/routines?agentId=${env.throwaway}`)).filter((r) => r.name === 'Daily brief')).toEqual([]) // no Daily brief on other Bots (earlier specs in the worker may have left routines of their own on the Throwaway)
  const all = await get<{ name: string; agentId: string }[]>('/api/routines')
  expect(all.filter((r) => r.name === 'Daily brief').map((r) => r.agentId)).toEqual([main.id])

  await boot()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Routines')
  const settings = page.getByTestId('bot-settings') // Details shows the Bot's routines above its settings, so scope to the settings' Routines tab
  const row = settings.locator(`#routine-${mine.find((r) => r.name === 'Daily brief')!.id}`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Daily brief')
  await expect(row.getByRole('switch', { name: 'Pause Daily brief' })).toBeVisible()
  await expect(settings.locator('.routine-item', { hasText: 'Daily brief' })).toHaveCount(1)
  // The briefings section (Meetings app detail, Dev mode > Engines & plugins > Built-in features) keeps only the meeting cards; the old morning-briefing card is gone.
  await page.keyboard.press('Escape') // close the Bot editor
  await enableDevMode(page)
  await openSettingsPage(page, 'Engines & plugins')
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Morning briefing', exact: true })).toHaveCount(0)
})

// Time and instructions are editable on the routine row, like any routine; both survive a reload.
test('edit the Daily brief time and instructions from the Routines page; they persist', async ({ page, env, boot }) => {
  const h = { authorization: `Bearer ${env.token}` }
  await boot()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Routines')
  const edit = async () => {
    const row = page.locator('.routine-item', { hasText: 'Daily brief' })
    await row.getByRole('button', { name: 'Edit Daily brief' }).click()
    return row
  }
  let row = await edit()
  await row.getByRole('combobox', { name: 'Repeat' }).click()
  await page.getByRole('option', { name: /weekdays/i }).click()
  await row.getByLabel('Time', { exact: true }).fill('07:15')
  const text = 'Keep it to five lines. Lead with the first meeting.'
  await row.getByLabel('Instructions').fill(text)
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(row.getByLabel('Instructions')).toHaveCount(0)
  const api = async () => ((await (await fetch(`${env.url}/api/routines`, { headers: h })).json()) as { name: string; prompt: string; cron: string; paused: boolean }[]).find((r) => r.name === 'Daily brief')!
  expect(await api()).toMatchObject({ cron: '15 7 * * 1-5', prompt: text })
  await page.reload()
  await openSettingsPage(page, 'Routines')
  row = await edit()
  await expect(row.getByRole('combobox', { name: 'Repeat' })).toContainText(/weekdays/i)
  await expect(row.getByLabel('Time', { exact: true })).toHaveValue('07:15')
  await expect(row.getByLabel('Instructions')).toHaveValue(text)
  await row.getByRole('button', { name: 'Cancel' }).click()
  expect((await api()).cron).toBe('15 7 * * 1-5')
})

test('the Details pane menu has Edit, and it edits instructions in place', async ({ page, env }) => {
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  const bots = (await call('GET', '/api/agents')) as { id: string; name: string }[]
  const id = bots.find((a) => a.name === 'Bot 07')!.id
  const r = await call('POST', '/api/routines', { agentId: id, name: 'Pane edit', prompt: 'old words', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, 'Bot 07')
  await page.keyboard.press('ControlOrMeta+i')
  const pane = await openStagePanel(page, 'Details')
  await pane.getByRole('button', { name: 'More for Pane edit', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click() // the routine row's own menu (not the Bot's)
  await pane.locator('textarea[aria-label="Instructions"]').fill('new words') // the routine's own field, not the Bot's Instructions in the settings below
  await pane.locator('.routine-item').filter({ has: page.locator('textarea[aria-label="Instructions"]') }).getByRole('button', { name: 'Save', exact: true }).click() // the routine's Save, not the Bot settings'
  await expect.poll(async () => ((await call('GET', '/api/routines')) as any[]).find((x) => x.id === r.id)?.prompt).toBe('new words')
})
