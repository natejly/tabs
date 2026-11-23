import { expect, test } from '../fixtures'
import { enableDevMode, openBotEditor, openSettingsPage } from '../settingsNav'
import { openStagePanel } from '../stage'

test('phone pairing works without Dev mode; Chrome import needs it; memory is listed in plain mode', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')
  expect(bot).toBeTruthy()
  const posted = await fetch(`${env.url}/api/memories`, { method: 'POST', headers, body: JSON.stringify({ agentId: bot!.id, text: 'likes tea' }) })
  expect(posted.ok, await posted.text()).toBe(true)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Memory & files', exact: true })).toHaveCount(0) // memory is the Memory tab of each Bot now

  await openSettingsPage(page, 'Devices')
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('heading', { name: 'Pair a phone' })).toBeVisible()
  await expect(settings).not.toContainText(/tailscale/i)
  await expect(settings).not.toContainText(/terminal/i)

  await enableDevMode(page)
  await page.keyboard.press('Escape') // leave Settings for the rail
  await openBotEditor(page, bot!.id, 'Memory')
  await expect(page.getByText('likes tea')).toBeVisible()
  await page.getByRole('button', { name: 'Edit likes tea' }).click()
  await page.getByRole('textbox', { name: 'Edit memory: likes tea' }).fill('likes coffee')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect(page.getByText('likes coffee')).toBeVisible()
  await page.getByRole('button', { name: 'Delete likes coffee' }).click()
  await page.getByRole('alertdialog', { name: 'Delete memory?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('likes coffee')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openStagePanel(page, 'Details')
  await openStagePanel(page, 'Computer')
  await expect(page.getByRole('button', { name: 'Import from Chrome…' })).toBeVisible()
  await page.getByRole('button', { name: 'Import from Chrome…' }).click()
  await expect(page.getByRole('dialog', { name: 'Import from Chrome' })).toBeVisible()
})
