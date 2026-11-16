import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

test('Computer tab opens on Screen by default (Dev mode; plain mode shows the terminal only)', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openStagePanel(page, 'Details')
  await openStagePanel(page, 'Computer')
  const view = page.getByTestId('computer-view')
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
  await expect(view.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'false')
  // Terminal sessions not visible until user clicks Terminal
  await expect(page.getByText('No terminal sessions')).toHaveCount(0)
  // Terminal is one click away
  await view.getByRole('button', { name: 'Terminal' }).click()
  await expect(view.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('No terminal sessions')).toBeVisible()
})
