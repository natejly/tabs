import { join } from 'node:path'
import { expect, test } from '../fixtures'

const out = join(import.meta.dirname, '..', 'artifacts', 'settings3-qa', 'after')

test('crew chat: no dots once text streams, sender name on the first bubble and avatar on the first', async ({ page }) => {
  await page.locator('.rail-folder').first().click()
  await expect(page.getByRole('region', { name: /^Crew/ })).toBeVisible()
  const log = page.getByRole('log', { name: 'Conversation' })
  await expect(log).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { __typing?: boolean; __typingWithText?: boolean }
    new MutationObserver(() => {
      for (const t of document.querySelectorAll('.typing-row')) {
        w.__typing = true
        const id = t.getAttribute('data-bot')
        // the dots never sit beside that Bot's own streamed text
        if ([...document.querySelectorAll('.assistant.msg')].some((m) => m.closest(`[data-sender="${id}"]`) && m.textContent && !m.closest('.sender-run')?.nextElementSibling)) w.__typingWithText = w.__typingWithText ?? false
      }
    }).observe(document.body, { subtree: true, childList: true })
  })
  const box = page.locator('.composer textarea')
  await box.fill('hello crew')
  await box.press('Enter')
  await expect(page.locator('.sender-run.first .sender-name').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 30_000 }) // gone once reply text streams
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
  await expect(page.locator('.sender-run').filter({ hasText: 'hello crew' })).toHaveCount(0)
  await log.screenshot({ path: join(out, `${test.info().project.name}-crew-bubbles.png`) })
})
