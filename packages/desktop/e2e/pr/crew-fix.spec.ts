import { expect, test } from '../fixtures'
import { PANE, openStagePanel } from '../stage'

// Leave no crew behind for later specs in the worker.
test.afterEach(async ({ env }) => {
  const h = { authorization: `Bearer ${env.token}` }
  const { crews } = await (await fetch(`${env.url}/api/crews`, { headers: h })).json() as { crews: { id: string; name: string }[] }
  for (const c of crews.filter((x) => x.name === 'Rowers')) await fetch(`${env.url}/api/crews/${c.id}`, { method: 'DELETE', headers: h })
})

test('New crew dialog creates a crew and ⌘I shows its members', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only; the fixture resets Dev mode per test
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'New crew' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: 'Name' }).fill('Rowers')
  await dlg.getByRole('checkbox', { name: /Bot 01/ }).click()
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Crew Rowers' })).toBeVisible()
  await expect(page.getByTestId('chat-identity')).toContainText('1 Bot') // the crew pill lives in the top rail, above the room (#920)

  const pane = page.locator(PANE)
  await expect(pane).toHaveCount(0)
  await openStagePanel(page, 'Details') // ⌘I shows the Stage; Details is its segment
  await expect(pane.getByRole('heading', { name: 'Members' })).toBeVisible()
  await expect(pane).toContainText('Bot 01')
  await page.keyboard.press('ControlOrMeta+i')
  await expect(pane).toHaveCount(0)
})
