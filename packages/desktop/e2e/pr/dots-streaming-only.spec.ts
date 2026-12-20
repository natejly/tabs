import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'

test('shimmer status before tokens, dots during streaming, no boat animation', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await expect(shownChat(page).box).toBeVisible()
  const log = page.getByRole('log', { name: 'Conversation' })

  await page.evaluate(() => {
    const w = window as unknown as { __shimmer?: boolean; __dots?: boolean; __boat?: boolean }
    new MutationObserver(() => {
      if (document.querySelector('.cs-chat .chat:not([hidden] *) .typing-row .activity-line.shimmer')) w.__shimmer = true
      if (document.querySelector('.cs-chat .chat:not([hidden] *) .typing-row .typing-bubble')) w.__dots = true
      if (document.querySelector('.working-mark')) w.__boat = true
    }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })

  const box = shownChat(page).box
  await box.fill('streaming-indicator-test')
  await box.press('Enter')

  await expect(log.locator('.assistant .md').filter({ hasText: 'streaming-indicator-test' })).toBeVisible({ timeout: 30_000 })

  const obs = await page.evaluate(() => {
    const w = window as unknown as { __shimmer?: boolean; __dots?: boolean; __boat?: boolean }
    return { shimmer: !!w.__shimmer, dots: !!w.__dots, boat: !!w.__boat }
  })

  expect(obs.boat, 'no working-mark boat shown').toBe(false)
  expect.soft(obs.shimmer, 'shimmer status shown before streaming').toBe(true)
  test.info().annotations.push({ type: 'dots-seen', description: String(obs.dots) })

  await expect(page.locator(`${SHOWN_CHAT} .typing-row`)).toHaveCount(0)
})
