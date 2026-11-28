import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

test('Computer tab opens on Screen by default (Dev mode; plain mode shows the terminal only)', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openStagePanel(page, 'Details')
  await openStagePanel(page, 'Computer')
  // The live screen sits on top and sessions (terminals included) are one list below it: no Screen/Terminal toggle, no separate Terminal sessions section.
  await expect(page.getByRole('region', { name: 'Live screen' })).toBeVisible()
  await expect(page.getByTestId('computer-view')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Terminal sessions' })).toHaveCount(0)
})
