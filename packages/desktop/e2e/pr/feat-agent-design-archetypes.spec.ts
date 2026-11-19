import { expect, test } from '../fixtures'

type A = { name: string; avatar?: { expression: string; prop: string; archetype?: string; shape: string }; avatarBy?: string }

test('Bot editor: detected archetype, randomize, reset, owner edits persist across reload', async ({ page, env }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: /Skip/ }).click()
  await dlg.getByLabel('Name', { exact: true }).fill('Code Helper')
  await expect(dlg.getByTestId('av-detected')).toHaveText('Coder')

  const preview = dlg.locator('.editor-id .pb svg')
  const before = await preview.innerHTML()
  await dlg.getByLabel('Expression', { exact: true }).selectOption('wink')
  await dlg.getByLabel('Prop', { exact: true }).selectOption('clock')
  await expect.poll(() => preview.innerHTML()).not.toBe(before)

  await dlg.getByRole('button', { name: 'Randomize' }).click()
  await dlg.getByRole('button', { name: 'Reset to archetype' }).click()
  await expect(dlg.getByLabel('Expression', { exact: true })).toHaveValue('auto')
  await expect(dlg.getByLabel('Prop', { exact: true })).toHaveValue('laptop')

  await dlg.getByLabel('Expression', { exact: true }).selectOption('starry')
  await dlg.getByLabel('Prop', { exact: true }).selectOption('book')
  await dlg.getByLabel('Shape', { exact: true }).selectOption('bean')
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0)

  await page.reload()
  const j = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as A[] | { agents: A[] }
  const a = (Array.isArray(j) ? j : j.agents).find((x) => x.name === 'Code Helper')
  expect(a?.avatar).toMatchObject({ expression: 'starry', prop: 'book', shape: 'bean', archetype: 'coder' })
  expect(a?.avatarBy).toBe('owner')
})
