import { test, expect, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('composer controls stay inside the box, Codex connects automatically and integrations are discoverable', async ({ page, env }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  const box = page.locator(`${SHOWN_CHAT} form.composer`)
  await expect(box.locator('.cshell-left .cshell-icon').first()).toBeVisible()
  const right = box.locator('.cshell-right')
  for (const sel of ['.cshell-perm', '.cshell-model', '.ctx-ring', '.cshell-send']) await expect(right.locator(sel)).toBeVisible()
  await expect(box.locator('.dictate-mic')).toHaveCount(0)
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const plan = page.getByRole('group', { name: 'ChatGPT plan', exact: true })
  await expect(plan).toContainText('Using your Codex sign-in')
  await expect(plan.getByRole('button', { name: 'Sign in with ChatGPT' })).toHaveCount(0)
  await openSettingsPage(page, 'Integrations')
  const grid = page.locator('[data-setting="integrations.list"]')
  for (const name of ['Notion', 'Slack', 'Gmail']) await expect(grid.getByText(name, { exact: true }).first()).toBeVisible()
  for (const [id, name] of [['connect-notion', 'Notion'], ['setup-slack', 'Slack']] as const) {
    await grid.getByTestId('integration-' + id).click()
    const dialog = page.getByRole('dialog', { name: 'Connect ' + name })
    await expect(dialog).toBeVisible()
    const signIn = dialog.getByRole('button', { name: 'Sign in', exact: true })
    if (name === 'Slack') await expect(signIn).toBeDisabled()
    else await expect(signIn).toBeEnabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
  await grid.getByText('Gmail', { exact: true }).click()
  await expect(page.getByText('Google Workspace', { exact: true }).first()).toBeVisible()
})
