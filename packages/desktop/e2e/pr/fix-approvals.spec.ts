import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openAutonomy = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Autonomy')
}

test('Settings > Autonomy: trusted domains add and remove', async ({ page }) => {
  await openAutonomy(page)
  const sec = page.getByRole('region', { name: 'Exceptions' }) // one section since 99ad83d8, was Trusted domains and Standing permissions
  await expect(sec).toContainText('even after reading untrusted content')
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
  await expect(page.getByRole('region', { name: 'Needs your OK' }).getByText('Nothing is waiting.')).toBeVisible()
  const r = await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers, body: JSON.stringify({ allowTools: ['box_write_file'] }) })
  expect(r.ok).toBe(true)
  const sec = page.getByRole('region', { name: 'Exceptions' }) // see 99ad83d8
  await expect(sec.getByText('box_write_file')).toBeVisible()
  await sec.getByRole('button', { name: 'Remove box_write_file for Bot 01' }).click()
  await expect(sec.getByText('box_write_file')).toHaveCount(0)
})
