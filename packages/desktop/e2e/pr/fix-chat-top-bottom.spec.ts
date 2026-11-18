import { call, longChat, shoot } from '../chatfix'
import { expect, setMainSize, test } from '../fixtures'

test('top scrim, composer backing, chrome sizes and slash rows', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  await longChat(page, e)
  await setMainSize(e.app, page, 1440, 900)
  const m = await page.evaluate(() => {
    const cs = (el: Element | null, pseudo?: string) => getComputedStyle(el!, pseudo)
    const bar = document.querySelector('.chat .chat-bar, .chat .chat-head')
    const tr = document.querySelector('.chat .transcript') as HTMLElement
    const chat = document.querySelector('.chat') as HTMLElement
    const dots = document.querySelector('[data-testid="chat-menu"]') as HTMLElement
    return {
      scrimH: cs(bar, '::before').height, scrimBg: cs(bar, '::before').backgroundColor, fadeH: cs(bar, '::after').height,
      padTop: cs(tr).paddingTop, composerH: chat.style.getPropertyValue('--composer-h'), backingH: cs(chat, '::before').height, backingBg: cs(chat, '::before').backgroundColor,
      fadeAbove: cs(chat, '::after').height, dots: [dots.getBoundingClientRect().width, dots.getBoundingClientRect().height, dots.querySelector('svg')!.getBoundingClientRect().width],
    }
  })
  expect(m.scrimH).toBe('40px'); expect(m.fadeH).toBe('16px')
  expect(m.scrimBg).toMatch(/0\.8\)?$/) // 80% of --bg
  expect(m.padTop).toBe('48px')
  expect(parseInt(m.composerH)).toBeGreaterThan(60)
  expect(m.backingH).toBe(m.composerH); expect(m.backingBg).not.toMatch(/rgba\(.*, 0\)/); expect(m.fadeAbove).toBe('24px')
  expect(m.dots).toEqual([32, 32, 16])

  // slash menu: /clear first, 32px rows, as wide as the composer, at most 720
  await page.locator('.composer textarea').fill('/')
  const pop = page.locator('.slash-list')
  await expect(pop).toBeVisible()
  await expect(pop.locator('[role=option]').first()).toContainText('/clear')
  expect((await pop.locator('[role=option]').first().boundingBox())!.height).toBe(32)
  expect((await pop.boundingBox())!.width).toBeLessThanOrEqual(720)
  await page.locator('.composer textarea').fill('')

  // the jump button sits on the column's right edge
  await page.evaluate(() => { const t = document.querySelector('.chat .transcript') as HTMLElement; t.scrollTop = 0 })
  const jump = page.locator('.chat-jump')
  await expect(jump).toBeVisible()
  const j = (await jump.boundingBox())!, tr = (await page.locator('.chat .transcript-col').boundingBox())!
  expect(j.x + j.width).toBeLessThanOrEqual(tr.x + tr.width + 1)

  // Open and the panel button draw over the scrim band: the band covers the top 40px of the pane
  await shoot(page, e, 'top-bottom', theme)
})
