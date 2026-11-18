import { test, expect, openBotChat } from '../fixtures'
import { openStagePanel, panelNames } from '../stage'

test('the Panels menu offers Context in Dev mode, and no Activity panel', async ({ page }) => {
  await page.evaluate(() => (window as unknown as { desktop: { setDevMode(v: boolean): void } }).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await openBotChat(page, 'Bot 01')
  await openStagePanel(page, 'Details')
  expect(await panelNames(page)).toContain('Context') // Dev mode adds the context ring (its tab opens from there)
  for (const n of ['Activity', 'Subagents']) await expect(page.locator(`.top-rail [data-pin][aria-label="${n}"]`)).toHaveCount(0)
  await page.keyboard.press('Escape')
  const pane = await openStagePanel(page, 'Context')
  await expect(pane.getByRole('heading', { name: 'Activity' })).toHaveCount(0)
  await expect(pane.getByRole('heading', { name: 'Background workers' })).toHaveCount(0)
  await expect(pane.locator('.cm-bar')).toBeVisible({ timeout: 10_000 }) // the Context panel is a meter bar + TOC (d019b278), not a 'Context window' heading
})
