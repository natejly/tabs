import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { openStagePanel, panelNames } from '../stage'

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
  // The pinned panel tabs (Computer, Details, Library) are always there. The context ring opens the Context panel only in Dev mode; otherwise it shows the breakdown popover.
  const ring = page.getByRole('button', { name: /^Context \d+% full/ })
  expect(await panelNames(page)).toContain('Computer')
  if (!(await ring.isVisible())) await page.locator('.top-rail [data-testid="chat-identity"]').click() // the ring is in the composer: at 900px Details is Full, so the chat comes as the drawer
  await expect(ring).toHaveAttribute('aria-haspopup', 'dialog')
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  await expect(ring).not.toHaveAttribute('aria-haspopup', 'dialog')
  const ctx = await openStagePanel(page, 'Context') // Dev mode: the ring opens the Context panel
  await expect(ctx).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  if (!(await ring.isVisible())) await page.locator('.top-rail [data-testid="chat-identity"]').click() // opening the Context panel put the chat away again
  await expect(ring).toHaveAttribute('aria-haspopup', 'dialog') // Dev mode off: back to the popover
}) 
