import { expect, test } from '../fixtures'
import { openBotSettings } from '../settingsNav'
import { PANE, openStagePanel } from '../stage'

const api = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot = async (env: { url: string; token: string }, name: string) => ((await api(env, 'GET', '/api/agents')) as any[]).find((a) => a.name === name).id as string

test('empty routines: one empty state, no routines text, no orphan heading, one Add routine button', async ({ page, env }) => {
  await page.locator('.rail-tile[aria-label="Bot 03"]').or(page.locator('.rail-tile[aria-label="Bot 01"]')).first().click()
  await expect(page.getByRole('region', { name: /^Chat with Bot 0[13]$/ })).toBeVisible() // see below: wait for the swap before ⌘I
  await openStagePanel(page, 'Details')
  const pane = page.locator(PANE)
  await expect(pane).toBeVisible()
  await expect(pane.getByText('No routines')).toHaveCount(0)
  await expect(pane.getByRole('heading', { name: 'Routines' })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Add routine' })).toHaveCount(1) // the empty state's one action (f87fc1721, #1180)
  await expect(pane.getByText('Nothing here yet')).toHaveCount(0)
  await expect(pane).toHaveText(/Nothing running\s*Plans, background work and routines for this Bot show up here\.\s*Add routine$/) // only the one empty state (34e49dcf), no routine chrome beyond its one Add routine action; the "This thread" section above it (98febe61) is not part of the Routines area
})

test('a seeded routine is listed; Run and Delete live in one More menu, keyboard reachable, delete confirms', async ({ page, env }) => {
  const id = await bot(env, 'Bot 02')
  const r = await api(env, 'POST', '/api/routines', { agentId: id, name: 'Declutter log', prompt: 'log it', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 02"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 02' })).toBeVisible() // the click swaps the open Main chat (#828): ⌘I before that lands on the old one
  await openStagePanel(page, 'Details')
  const pane = page.locator(PANE)
  await expect(pane.getByRole('heading', { name: 'Routines' })).toBeVisible()
  await expect(pane).toContainText('Declutter log')
  // the always-visible Run/Delete icon pair is gone
  await expect(pane.getByRole('button', { name: 'Run Declutter log now' })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Delete Declutter log' })).toHaveCount(0)
  const more = pane.getByRole('button', { name: 'More for Declutter log', exact: true })
  await more.focus() // keyboard: Enter opens the menu, items are menuitems
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Run now' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
  // Run now works
  await page.getByRole('menuitem', { name: 'Run now' }).click()
  await expect.poll(async () => (await api(env, 'GET', '/api/routines') as any[]).find((x) => x.id === r.id)?.lastRunAt ?? null, { timeout: 15_000 }).not.toBeNull()
  // Delete confirms first; Cancel keeps it, confirming removes it
  await more.click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const dlg = page.getByRole('alertdialog') // a danger confirm
  await expect(dlg).toContainText('Delete routine?')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  expect(((await api(env, 'GET', '/api/routines')) as any[]).some((x) => x.id === r.id)).toBe(true)
  await more.click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => ((await api(env, 'GET', '/api/routines')) as any[]).some((x) => x.id === r.id)).toBe(false)
  await expect(pane.getByRole('heading', { name: 'Routines' })).toHaveCount(0)
  await expect(pane).not.toContainText('Nothing running') // deleting the last routine leaves no heading and no empty text (the "This thread" section, 98febe61, stays)
})

test('the Bot editor Routines tab keeps its own Run and Delete buttons', async ({ page, env }) => {
  const id = await bot(env, 'Bot 02')
  const r = await api(env, 'POST', '/api/routines', { agentId: id, name: 'Page routine', prompt: 'x', trigger: { kind: 'cron', cron: '0 8 * * *' } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail-tile[aria-label="Bot 02"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 02' })).toBeVisible()
  await openBotSettings(page, 'routines') // Routines live on the Bot now (Settings > "On each Bot")
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('tab', { name: 'Routines' }).click()
  await expect(dlg.getByRole('button', { name: 'Run Page routine now' })).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Delete Page routine' })).toBeVisible()
  await api(env, 'DELETE', `/api/routines/${r.id}`)
})

test('the Computer tab no longer has a Refresh button; Stop and Reset remain', async ({ page }) => {
  await page.locator('.rail-tile[aria-label="Bot 01"]').click()
  await expect(page.getByRole('region', { name: 'Chat with Bot 01' })).toBeVisible() // see above
  await openStagePanel(page, 'Details')
  const pane = page.locator(PANE)
  await openStagePanel(page, 'Computer')
  await expect(pane.getByRole('button', { name: 'Stop' })).toBeVisible()
  await expect(pane.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
  await expect(pane.getByRole('button', { name: 'Reset' })).toBeVisible()
})
