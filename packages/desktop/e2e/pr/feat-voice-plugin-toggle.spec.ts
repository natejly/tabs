import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

test('Voice is a plugin: off hides mic, live voice, /talk and Settings > Voice; on brings them back', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await expect(page.getByRole('button', { name: 'Hands-free voice' })).toBeVisible()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toBeVisible()
  await enableDevMode(page) // the built-in feature cards are Dev mode, on Engines & Macs
  await openSettingsPage(page, 'Engines & Macs')
  const plugins = page.getByRole('region', { name: 'Built-in features', exact: true })
  await plugins.getByRole('button', { name: /Voice/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Voice' })).toBeVisible()
  const sw = page.getByRole('switch', { name: 'Voice on for the whole app' })
  await expect(sw).toHaveAttribute('aria-checked', 'true')

  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await page.locator('.back', { hasText: 'Apps' }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toHaveCount(0)

  await page.locator('.rail-bot').first().click()
  await expect(page.getByRole('button', { name: 'Start live voice' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Hands-free voice|Push to talk/ })).toHaveCount(0)
  await page.locator('.composer textarea').fill('/tal')
  await expect(page.getByText('Start or end a hands-free voice conversation')).toHaveCount(0)
  await page.locator('.composer textarea').fill('')

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Engines & Macs')
  await plugins.getByRole('button', { name: /Voice/ }).click()
  await page.getByRole('switch', { name: 'Voice on for the whole app' }).click()
  await expect(page.getByRole('switch', { name: 'Voice on for the whole app' })).toHaveAttribute('aria-checked', 'true')
  await page.locator('.back', { hasText: 'Apps' }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('region', { name: 'Voice', exact: true })).toBeVisible()
  await page.locator('.rail-bot').first().click()
  await expect(page.getByRole('button', { name: 'Hands-free voice' })).toBeVisible()
})
