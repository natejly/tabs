import { call, longChat, shoot } from '../chatfix'
import { expect, setMainSize, test, shownChat, SHOWN_CHAT } from '../fixtures'

test('top clearance, composer backing and slash rows', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  await longChat(page, e)
  await setMainSize(e.app, page, 1440, 900)
  // The top rail owns the name pill and the panel control (#920): the chat has no header bar, scrim or dots menu of its own.
  const m = await page.evaluate(() => {
    const cs = (el: Element | null, pseudo?: string) => getComputedStyle(el!, pseudo)
    const tr = document.querySelector('.cs-chat .chat:not([hidden] *) .transcript') as HTMLElement
    const chat = document.querySelector('.cs-chat .chat:not([hidden] *)') as HTMLElement
    return {
      bar: !!document.querySelector('.chat .chat-bar, .chat .chat-head'), dots: !!document.querySelector('[data-testid="chat-menu"]'),
      padTop: cs(tr).paddingTop, composerH: chat.style.getPropertyValue('--composer-h'), backingH: cs(chat, '::before').height, backingBg: cs(chat, '::before').backgroundColor,
      fadeAbove: cs(chat, '::after').height,
    }
  })
  expect(m.bar).toBe(false); expect(m.dots).toBe(false)
  expect(m.padTop).toBe('16px') // the 40px row is above the panel (#1115): a normal top pad
  expect(parseInt(m.composerH)).toBeGreaterThan(60)
  expect(m.backingH).toBe(m.composerH); expect(m.backingBg).not.toMatch(/rgba\(.*, 0\)/); expect(m.fadeAbove).toBe('24px')

  // slash menu: /clear first, 32px rows, as wide as the composer, at most 720
  await shownChat(page).box.fill('/')
  const pop = page.locator('.slash-list')
  await expect(pop).toBeVisible()
  await expect(pop.locator('[role=option]').first()).toContainText('/clear')
  expect((await pop.locator('[role=option]').first().boundingBox())!.height).toBe(32)
  expect((await pop.boundingBox())!.width).toBeLessThanOrEqual(960)
  await shownChat(page).box.fill('')

  // the jump button sits on the column's right edge
  await page.evaluate(() => { const t = document.querySelector('.cs-chat .chat:not([hidden] *) .transcript') as HTMLElement; t.scrollTop = 0 })
  const jump = page.locator('.chat-jump')
  await expect(jump).toBeVisible()
  const j = (await jump.boundingBox())!, tr = (await page.locator(`${SHOWN_CHAT} .transcript-col`).boundingBox())!
  expect(j.x + j.width).toBeLessThanOrEqual(tr.x + tr.width + 1)

  await shoot(page, e, 'top-bottom', theme)
})
