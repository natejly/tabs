import { writeFileSync } from 'node:fs'
import { call, shoot } from '../chatfix'
import { expect, setMainSize, test, shownChat, SHOWN_CHAT } from '../fixtures'

// A run whose only step failed ends without a "Didn't finish" card; the turn keeps trying (recovery nudge) and then just stops.
test('a failed step leaves no Didn\'t finish card', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  writeFileSync(e.fakeScript, JSON.stringify({ 'pa-read': { match: 'pa read', tool: 'box_read_file', input: { path: '/home/box/missing.txt' } } }))
  const bot = await call(e, 'POST', '/api/agents', { name: 'Persist Bot', plugins: ['computer'] })
  await call(e, 'PATCH', `/api/agents/${bot.id}`, { plugins: ['computer'] })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(e.app, page, 1440, 900)
  await page.locator('.rail').getByRole('button', { name: 'Persist Bot', exact: true }).click()
  const area = shownChat(page).box
  await area.waitFor()
  await area.fill('pa read'); await area.press('Enter')
  await expect(page.getByText('Done.').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500) // a card, if any, lands at turn end
  await expect(page.locator(`${SHOWN_CHAT} .wg-card[aria-label="Handoff"]`)).toHaveCount(0)
  await expect(page.getByText("Didn't finish")).toHaveCount(0)
  await expect(page.getByText('Not done:')).toHaveCount(0)
  await shoot(page, e, 'no-failed-card', theme)
})
