import { expect, test } from '../fixtures'

test('New Bot: picking a hat updates the preview and persists as owner-chosen', async ({ page, env }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: /Skip/ }).click()
  await dlg.getByLabel('Name', { exact: true }).fill('Hat Tester')
  const preview = dlg.locator('.editor-id .pb svg')
  const before = await preview.innerHTML()
  await dlg.getByLabel('Hat', { exact: true }).selectOption('crown')
  await expect.poll(() => preview.innerHTML()).not.toBe(before)
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0)
  type A = { name: string; avatar?: { hat: string }; avatarBy?: string }
  const j = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as A[] | { agents: A[] }
  const agents = Array.isArray(j) ? j : j.agents
  const a = agents.find((x) => x.name === 'Hat Tester')
  expect(a?.avatar?.hat).toBe('crown')
  expect(a?.avatarBy).toBe('owner')
})
