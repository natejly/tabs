import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openStagePanel } from '../stage'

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

test('Panels menu updates while Dev mode changes', async ({ page, env }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openStagePanel(page, 'Details')
  const panels = async () => page.getByRole('group', { name: 'Panel' }) // the Stage's segments
  let p = await panels()
  await expect(p.getByRole('button', { name: 'Computer' })).toBeVisible()
  await expect(p.getByRole('button', { name: 'Context' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Shift+T')
  p = await panels()
  await expect(p.getByRole('button', { name: 'Context' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+Shift+T')
  p = await panels()
  await expect(p.getByRole('button', { name: 'Context' })).toHaveCount(0)
  await page.keyboard.press('Escape')
})
