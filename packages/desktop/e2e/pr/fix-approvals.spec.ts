import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openAutonomy = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Safety')
}

test('Settings > Autonomy: trusted domains add and remove', async ({ page }) => {
  await openAutonomy(page)
  const sec = page.getByRole('region', { name: 'What Bots can do' }) // trusted domains are in this Safety section
  await expect(sec).toContainText('Sites your Bot may open without asking')
  await sec.getByRole('textbox', { name: 'Add a trusted domain' }).fill('*.github.com')
  await sec.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sec.getByText('github.com', { exact: true })).toBeVisible()
  await sec.getByRole('button', { name: 'Remove github.com' }).click()
  await expect(sec.getByText('github.com', { exact: true })).toHaveCount(0)
})

test('Settings > Autonomy: no "Needs you" roll-up and a Bot\'s standing permission listed and removable', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  await openAutonomy(page)
  await expect(page.getByRole('region', { name: 'What Bots can do' })).toBeVisible() // the "Needs you" roll-up is gone: waiting Bots ask in their own chat
  await expect(page.locator('[data-setting="autonomy.waiting"]')).toHaveCount(0)
  const r = await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers, body: JSON.stringify({ allowTools: ['box_write_file'] }) })
  expect(r.ok).toBe(true)
  // The roll-up on Settings is gone: a Bot's standing permissions are edited in its Bot editor (General, under More).
  await page.locator(`.rail-bot[data-id="${bot.id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  const editor = page.getByTestId('bot-settings')
  await editor.getByText('More', { exact: true }).click() // the section is closed for an existing Bot; click waits for the editor to render (a count() check raced it)
  await editor.getByRole('button', { name: 'Remove box_write_file' }).click()
  await expect(editor.getByText('Nothing yet.').first()).toBeVisible()
  await page.keyboard.press('Escape')
})
