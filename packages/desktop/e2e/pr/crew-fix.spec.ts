import { expect, test } from '../fixtures'

// The crew moves Bot 01 into a folder; left behind it hides Bot 01 from the rail for every later spec in the worker.
test.afterEach(async ({ env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const { crews } = await (await fetch(`${env.url}/api/crews`, { headers: h })).json() as { crews: { id: string; name: string }[] }
  for (const c of crews.filter((x) => x.name === 'Rowers')) await fetch(`${env.url}/api/crews/${c.id}`, { method: 'DELETE', headers: h })
})

test('New crew dialog creates a crew and ⌘I shows its members', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'New crew' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: 'Name' }).fill('Rowers')
  await dlg.getByRole('checkbox', { name: /Bot 01/ }).click()
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Crew Rowers' }).getByText('Crew · 1 Bot')).toBeVisible()

  const pane = page.locator('.right-pane')
  await expect(pane).toHaveCount(0)
  await page.keyboard.press('Meta+i')
  await expect(pane.getByRole('heading', { name: 'Members' })).toBeVisible()
  await expect(pane).toContainText('Bot 01')
  await page.keyboard.press('Meta+i')
  await expect(pane).toHaveCount(0)
})
