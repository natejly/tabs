import { expect, test } from '../fixtures'

test('phone pairing works without Dev mode; Chrome import needs it; memory is listed in plain mode', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const agents = (await (await fetch(`${env.url}/api/agents`, { headers })).json()) as { id: string; name: string }[]
  const bot = agents.find((a) => a.name === 'Bot 01')
  expect(bot).toBeTruthy()
  const posted = await fetch(`${env.url}/api/memories`, { method: 'POST', headers, body: JSON.stringify({ agentId: bot!.id, text: 'likes tea' }) })
  expect(posted.ok, await posted.text()).toBe(true)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()

  await page.locator('.set-nav').getByRole('tab', { name: 'Devices', exact: true }).click()
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('heading', { name: 'Pair a phone' })).toBeVisible()
  await expect(settings).not.toContainText(/tailscale/i)
  await expect(settings).not.toContainText(/terminal/i)

  await page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await page.locator('.set-nav').getByRole('tab', { name: 'Memory', exact: true }).click()
  await page.locator('.settings-page').getByLabel('Bot', { exact: true }).selectOption({ label: 'Bot 01' })
  await expect(page.getByText('likes tea')).toBeVisible()
  await page.getByRole('button', { name: 'Edit likes tea' }).click()
  await page.getByRole('textbox', { name: 'Memory' }).fill('likes coffee')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('likes coffee')).toBeVisible()
  await page.getByRole('button', { name: 'Delete likes coffee' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('likes coffee')).toHaveCount(0)

  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  await expect(page.getByRole('button', { name: 'Import from Chrome…' })).toBeVisible()
  await page.getByRole('button', { name: 'Import from Chrome…' }).click()
  await expect(page.getByRole('dialog', { name: 'Import from Chrome' })).toBeVisible()
})
