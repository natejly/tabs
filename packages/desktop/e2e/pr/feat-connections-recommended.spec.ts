import { expect, test } from '../fixtures'

test('Connections tags suggestions: Add pre-fills the MCP dialog, Hide persists on the server, Restore brings it back', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Connections', exact: true }).click()
  const add = page.getByRole('region', { name: 'Add a service', exact: true })
  await expect(add).toBeVisible()
  const github = add.getByRole('button', { name: /^GitHub/ })
  await expect(github).toContainText('Suggested')

  // Add opens the existing dialog with the vendor's URL filled in; nothing is stored until the owner connects and adds
  await add.locator('.app-cell').filter({ has: page.getByText('GitHub', { exact: true }) }).getByRole('button', { name: 'Add', exact: true }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByLabel('URL')).toHaveValue(/^https:\/\//)
  await expect(dlg.getByLabel('Name', { exact: true })).toHaveValue('GitHub')
  await dlg.getByRole('button', { name: 'Cancel' }).click()

  // Hide is stored in the server, so it survives a reload
  await add.getByRole('button', { name: 'Hide the suggestion for GitHub' }).click()
  await expect(github).toHaveCount(0)
  const stored = await (await fetch(`${env.url}/api/recommended`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { items: { id: string }[]; hidden: number }
  expect(stored.hidden).toBe(1)
  expect(stored.items.some((i) => i.id === 'mcp-github')).toBe(false)
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Connections', exact: true }).click()
  await expect(github).toHaveCount(0)

  await add.getByRole('button', { name: 'Show hidden suggestions' }).click()
  await expect(github).toBeVisible()
})
