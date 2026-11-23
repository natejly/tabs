import type { Page } from '@playwright/test'
import { expect, openBotChat, test } from '../fixtures'

const LONG = Array.from({ length: 90 }, (_, i) => `word${i + 1}`).join(' ')

const openBot = openBotChat // waits for this Bot's own composer: a Main chat is already open (#828)

test('shimmer status: no ellipsis, 15px (same size as the reply), left edge as the reply bubble', async ({ page }) => {
  await openBot(page, 'Bot 02')
  await page.evaluate(() => {
    const w = window as unknown as { __sh?: { text: string; size: string; x: number } }
    new MutationObserver(() => {
      if (w.__sh) return
      const el = document.querySelector('.typing-row .activity-line.shimmer, .sender-body .activity-line.shimmer')
      if (el?.textContent) w.__sh = { text: el.textContent, size: getComputedStyle(el).fontSize, x: el.getBoundingClientRect().left } // the status text itself: the mini Bot sits before it in the row, so the text lines up with the reply text
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  const box = page.locator('.composer textarea')
  await box.fill(`shimmer check ${LONG}`)
  await box.press('Enter')
  const reply = page.getByRole('log', { name: 'Conversation' }).locator('.assistant .md p').filter({ hasText: 'shimmer check' }).first()
  await expect(reply).toBeVisible({ timeout: 30_000 })
  const sh = await page.evaluate(() => (window as unknown as { __sh?: { text: string; size: string; x: number } }).__sh)
  expect(sh, 'shimmer status was shown').toBeTruthy()
  expect(sh!.text).not.toMatch(/(…|\.\.\.)$/)
  expect(sh!.size).toBe('15px') // same size as the reply: the 13px status read as a footnote (chat-fidelity.css)
  expect(await reply.evaluate((e) => getComputedStyle(e).fontSize)).toBe('15px')
  const rx = await reply.evaluate((e) => (e.closest('.assistant') ?? e).getBoundingClientRect().left)
  test.info().annotations.push({ type: 'alignment', description: `shimmer x=${sh!.x} reply x=${rx}` })
  // The status row leads with the Bot's 28px mini character (#824), so the shimmer text starts that far (plus its gap) right of the reply's left edge.
  expect(sh!.x - rx, `shimmer x=${sh!.x} reply x=${rx}`).toBeGreaterThanOrEqual(0)
  expect(sh!.x - rx, `shimmer x=${sh!.x} reply x=${rx}`).toBeLessThanOrEqual(28 + 12 + 4)
})

test('composer while busy: no stop button, steer label, "stop!" ends the turn early', async ({ page }) => {
  await openBot(page, 'Bot 10')
  const box = page.locator('.composer textarea')
  await box.fill(`busy check ${LONG}`)
  await box.press('Enter')
  const log = page.getByRole('log', { name: 'Conversation' })
  await box.fill('hmm')
  await expect(page.locator('.composer button.send')).toHaveAttribute('aria-label', 'Send to the running turn', { timeout: 15_000 })
  await expect(page.locator('.composer').getByRole('button', { name: /stop/i })).toHaveCount(0)
  await box.fill('stop!')
  await box.press('Enter')
  await expect(page.locator('.typing-row')).toHaveCount(0, { timeout: 10_000 })
  await page.waitForTimeout(1500)
  await expect(log.locator('.assistant .md').filter({ hasText: 'word90' })).toHaveCount(0) // the turn stopped before its last word (a stopped turn may leave no reply at all)
})

test('trailing button: live voice when empty, Send once there is text', async ({ page }) => {
  await openBot(page, 'Bot 11')
  const box = page.locator('.composer textarea')
  await expect(page.getByRole('button', { name: 'Start live voice' })).toBeVisible()
  await box.fill('hello')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start live voice' })).toHaveCount(0)
  await box.fill('')
  await expect(page.getByRole('button', { name: 'Start live voice' })).toBeVisible()
})

test('citation markers are stripped from the rendered reply', async ({ page }) => {
  await openBot(page, 'Bot 05')
  const box = page.locator('.composer textarea')
  await box.fill('see citeturn0search1turn0search3 and citeturn1news2 done')
  await box.press('Enter')
  const reply = page.getByRole('log', { name: 'Conversation' }).locator('.assistant .md').filter({ hasText: 'Mock reply' }).filter({ hasText: 'done' }).last() // our reply, not an older one that happens to say "done" (HL-MAIN-DONE in a shared Bot)
  await expect(reply).toBeVisible({ timeout: 30_000 })
  const t = (await reply.textContent()) ?? ''
  expect(t).not.toContain('citeturn')
  expect(t).not.toContain('//')
})
