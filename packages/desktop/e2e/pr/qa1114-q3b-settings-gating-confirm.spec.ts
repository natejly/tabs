import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Act on its own asks before Settings saves it', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await level.getByRole('radio', { name: 'Ask first' }).click()
  await level.getByRole('radio', { name: 'Act on its own' }).click()
  const dialog = page.getByRole('dialog', { name: 'Act on its own?' })
  await expect(dialog).toContainText('The Bot will run tools without asking in this chat')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(level.getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-checked', 'true')
  await level.getByRole('radio', { name: 'Act on its own' }).click()
  await dialog.getByRole('button', { name: 'Turn on' }).click()
  await expect(level.getByRole('radio', { name: 'Act on its own' })).toHaveAttribute('aria-checked', 'true')
})

test('Bot panel tabs update while Dev mode changes', async ({ page, env }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await pane.getByRole('tab', { name: 'Computer' }).click()
  await expect(pane.getByRole('tab', { name: 'Computer' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Shift+T')
  await expect(pane.getByRole('tab', { name: 'Context' })).toBeVisible()
  await pane.getByRole('tab', { name: 'Context' }).click()
  await page.keyboard.press('ControlOrMeta+Shift+T')
  await expect(pane.getByRole('tab', { name: 'Context' })).toHaveCount(0)
  await expect(pane.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')
})
