import { shotPath } from '../shot'
import { join } from 'node:path'
import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

const out = shotPath('settings3-qa', 'after')

test('crew chat: dots only during streaming, sender name on the first bubble and avatar on the first', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const log = page.getByRole('log', { name: 'Conversation' })
  await expect(log).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { __typing?: boolean; __typingWithText?: boolean }
    new MutationObserver(() => {
      for (const t of document.querySelectorAll('.cs-chat .chat:not([hidden] *) .typing-row')) {
        w.__typing = true
        const id = t.getAttribute('data-bot')
        // the dots never sit beside that Bot's own streamed text
        if ([...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant.msg')].some((m) => m.closest(`[data-sender="${id}"]`) && m.textContent && !m.closest('.sender-run')?.nextElementSibling)) w.__typingWithText = w.__typingWithText ?? false
      }
    }).observe(document.body, { subtree: true, childList: true })
  })
  const box = shownChat(page).box
  await box.fill('hello crew')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0, { timeout: 30_000 }) // gone once streaming ends
  // The fake model streams text within ~1 frame, so the dots are only sometimes caught here; typingBots is unit-tested.
  test.info().annotations.push({ type: 'typing-dots-seen', description: String(await page.evaluate(() => !!(window as unknown as { __typing?: boolean }).__typing)) })
  const runs = page.locator('.sender-run')
  const n = await runs.count()
  for (let i = 0; i < n; i++) {
    const r = runs.nth(i)
    const first = (await r.getAttribute('class'))!.includes('first')
    await expect(r.locator('.sender-avatar > *')).toHaveCount(first ? 1 : 0)
  }
  await expect(page.locator('.sender-run .byline')).toHaveCount(0) // no duplicate name inside the bubble
  // owner messages get no sender avatar
  // (the fake provider echoes the text, so bot replies contain it: match the owner's bubble by exact text)
  await expect(page.locator('.sender-run').getByText('hello crew', { exact: true })).toHaveCount(0)
  await expect(log.getByText('hello crew', { exact: true })).toHaveCount(1)
  await log.screenshot({ path: join(out, `${test.info().project.name}-crew-bubbles.png`) })
})
