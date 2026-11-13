import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openAutonomy = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Autonomy')
}

test('Settings > Autonomy: trusted domains add and remove', async ({ page }) => {
  await openAutonomy(page)
  const sec = page.getByRole('region', { name: 'Your rules' }) // trusted domains share this section with the standing permissions
  await expect(sec).toContainText('Sites your Bot may open without asking')
  await sec.getByRole('textbox', { name: 'Add a trusted domain' }).fill('*.github.com')
  await sec.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sec.getByText('github.com', { exact: true })).toBeVisible()
  await sec.getByRole('button', { name: 'Remove github.com' }).click()
  await expect(sec.getByText('github.com', { exact: true })).toHaveCount(0)
})

test('Settings > Autonomy: empty "Needs your OK" and a Bot\'s standing permission listed and removable', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')!
  await openAutonomy(page)
  await expect(page.locator('[data-setting="autonomy.waiting"]').getByText('Nothing is waiting.')).toBeVisible()
  const r = await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers, body: JSON.stringify({ allowTools: ['box_write_file'] }) })
  expect(r.ok).toBe(true)
  // The Settings list is a read-only roll-up; each Bot's list is edited in its Bot editor (Edit).
  const sec = page.getByRole('region', { name: 'Your rules' })
  await expect(sec.getByText(/^Bot 01: /)).toBeVisible()
  await sec.getByRole('button', { name: 'Edit Bot 01', exact: true }).click()
  const editor = page.getByRole('dialog')
  await editor.getByText('More', { exact: true }).click()
  await editor.getByRole('button', { name: 'Remove box_write_file' }).click()
  await expect(editor.getByText('Nothing yet.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sec.getByText(/^Bot 01: /)).toHaveCount(0)
})
