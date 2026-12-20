import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// macOS native full screen hides the Bot pill; a message sent mid-turn shows no "Steering…" chip.
test('the Bot pill hides in native full screen and returns when it ends', async ({ page, env }) => {
  await openBotChat(page, 'Bot 10')
  const pill = page.getByTestId('chat-identity')
  await expect(pill).toBeVisible()
  const send = (on: boolean) => env.app.evaluate(({ BrowserWindow }, v) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:fullscreen', v) }, on) // the event main sends on enter-full-screen, without a real Space switch
  await send(true)
  await expect(pill).toBeHidden()
  await send(false)
  await expect(pill).toBeVisible()
})

let before = ''
test.beforeEach(async ({ env }) => { before = readFileSync(env.fakeScript, 'utf8'); writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(before), 'fs-hold': { match: 'ff hold calendar', tool: 'calendar_list', input: {}, holdMs: 60_000 } }, null, 2)) })
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('no Steering… text while a message steers a running turn', async ({ page }) => {
  await openBotChat(page, 'Bot 11')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('ff hold calendar'); await box.press('Enter')
  await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toContainText(/Reading your calendar/, { timeout: 20_000 })
  await box.fill('steer: do something else'); await box.press('Enter')
  await expect(page.getByText('Steering…')).toHaveCount(0)
  await expect(page.locator('.steer-chip, .bubble.queued').last()).toBeVisible({ timeout: 10_000 }) // the newest: an earlier spec's chip can still be in this shared Bot's chat
  await expect(page.getByText('Steering…')).toHaveCount(0)
})
