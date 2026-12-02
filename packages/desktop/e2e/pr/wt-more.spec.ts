import { expect, test } from '../fixtures'

// #126: the empty palette is Bots + Memory + actions; installed plugins (Meetings...) are found by typing.
test('More menu ends with New bot, New routine (New crew is Dev mode only); installed plugins are found by typing', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('option', { name: 'Meetings', exact: true })).toHaveCount(0)
  await page.locator('.palette input').fill('>') // commands only
  const labels = (await page.locator('.palette-list [role=option] .truncate').allTextContents()).map((s) => s.trim())
  expect(labels.filter((l) => ['New bot', 'New crew', 'Routines', 'New routine'].includes(l)).sort()).toEqual(['New bot', 'New crew', 'New routine', 'Routines']) // New crew is in ⌘N for everyone now
  await page.locator('.palette input').fill('Meetings')
  await expect(page.getByRole('option', { name: 'Google Workspace', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: /^Meetings\b/ }).first().click() // the row's name carries its shortcut or verb hint
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()

  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  await expect(page.getByRole('dialog').locator('textarea')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'New crew' })).toBeVisible()
})
