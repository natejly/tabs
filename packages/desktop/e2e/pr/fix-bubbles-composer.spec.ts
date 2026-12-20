import { call, longChat, shoot } from '../chatfix'
import { expect, setMainSize, test, shownChat, SHOWN_CHAT } from '../fixtures'

test('composer, bubbles, one column, whole-px type', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  await longChat(page, e, 'Bubble Bot', 3)
  await setMainSize(e.app, page, 1440, 900)
  const area = shownChat(page).box

  // composer at rest (one field line plus the bottom row) (the box autofocuses: blur first), then focused
  await area.evaluate((t) => (t as HTMLElement).blur())
  await page.waitForTimeout(300)
  const rest = await page.locator(`${SHOWN_CHAT} .composer`).evaluate((c) => { const s = getComputedStyle(c); const b = c.getBoundingClientRect(); const send = c.querySelector('.btn.send') as HTMLElement; const sb = send.getBoundingClientRect(); return { h: b.height, w: b.width, r: s.borderRadius, shadow: s.boxShadow, border: s.borderColor, sendW: sb.width, sendH: sb.height, sendR: getComputedStyle(send).borderRadius } })
  expect(rest).toMatchObject({ h: 90, r: '16px', shadow: 'none', sendW: 30, sendH: 30 })
  expect(rest.sendR).toMatch(/^(50%|15px)$/) // a true circle
  expect(rest.w).toBe(960)
  await area.focus()
  await page.waitForTimeout(300)
  const focus = await page.locator(`${SHOWN_CHAT} .composer`).evaluate((c) => { const s = getComputedStyle(c); const t = getComputedStyle(c.querySelector('textarea')!); return { shadow: s.boxShadow, border: s.borderColor, ta: [t.outlineStyle, t.boxShadow, t.backgroundColor] } })
  expect(focus.shadow).toBe('none')
  expect(focus.border).toBe(rest.border) // focus is a faint fill, never a border
  expect(focus.ta).toEqual(['none', 'none', 'rgba(0, 0, 0, 0)'])

  // bubbles: owner tinted by the Bot colour, Bot raised with no border, radius 16
  const b = await page.evaluate(() => {
    const bot = document.querySelector('.cs-chat .chat:not([hidden] *) .bub-agent .assistant') as HTMLElement, own = document.querySelector('.cs-chat .chat:not([hidden] *) .bub-user .bubble.user') as HTMLElement
    const cs = (el: HTMLElement) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, bw: s.borderTopWidth, r: s.borderTopLeftRadius, lh: s.lineHeight, fs: s.fontSize } }
    const raised = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()
    return { bot: cs(bot), own: cs(own), botLeft: bot.getBoundingClientRect().left, botW: bot.getBoundingClientRect().width, raised, comp: document.querySelector('.cs-chat .chat:not([hidden] *) .composer')!.getBoundingClientRect().left, col: document.querySelector('.cs-chat .chat:not([hidden] *) .transcript-col')!.getBoundingClientRect() }
  })
  expect(b.bot).toMatchObject({ bw: '0px', r: '16px', lh: '22px', fs: '15px' })
  expect(b.own).toMatchObject({ bw: '0px', r: '16px', lh: '22px' })
  expect(b.own.bg).not.toBe(b.bot.bg)
  expect(b.botW).toBeLessThanOrEqual(960)
  expect(Math.abs(b.botLeft - b.comp)).toBeLessThanOrEqual(1) // one shared left edge
  expect(b.col.width).toBe(960)

  // a run of Bot bubbles: 2px apart, 4px where they join, full 16 at the ends (synthetic neighbour: the fake model replies in one bubble)
  const run = await page.evaluate(() => {
    const last = document.querySelector('.cs-chat .chat:not([hidden] *) .bubbles .bub-agent') as HTMLElement
    const twin = last.cloneNode(true) as HTMLElement
    last.classList.remove('bub-tail') // a run's first bubble is not the tail
    last.after(twin)
    const r = (el: Element) => { const s = getComputedStyle(el.querySelector('.assistant')!); return [s.borderTopLeftRadius, s.borderBottomLeftRadius] }
    return { first: r(last), second: r(twin), gap: twin.getBoundingClientRect().top - last.getBoundingClientRect().bottom }
  })
  expect(run.gap).toBe(2)
  expect(run.first[1]).toBe('4px'); expect(run.second[0]).toBe('4px')

  // whole-px type everywhere in the chat; the status line is a static line
  const frac = await page.evaluate(() => [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) *')].filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((el) => parseFloat(getComputedStyle(el).fontSize)).filter((n) => !Number.isInteger(n)))
  expect(frac).toEqual([])
  const sh = await page.evaluate(() => { const s = document.createElement('span'); s.className = 'shimmer status-flip'; document.body.append(s); const c = getComputedStyle(s); return [c.backgroundImage, c.animationName, c.webkitTextFillColor !== 'rgba(0, 0, 0, 0)'] })
  expect(sh[0]).toContain('linear-gradient'); expect(sh[1]).toBe('status-flip, shimmer-text'); expect(sh[2]).toBe(false)

  await shoot(page, e, 'bubbles', theme)

  // an empty chat's composer: no glow, no inner rectangle
  const bot = await call(e, 'POST', '/api/agents', { name: 'Empty Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Empty Bot', exact: true }).click()
  await shownChat(page).box.focus()
  const empty = await page.locator(`${SHOWN_CHAT} .composer`).evaluate((c) => { const t = c.querySelector('textarea')!; const s = getComputedStyle(t); return { shadow: getComputedStyle(c).boxShadow, ta: [s.outlineStyle, s.boxShadow, s.backgroundColor, s.borderTopWidth] } })
  expect(empty.shadow).toBe('none'); expect(empty.ta).toEqual(['none', 'none', 'rgba(0, 0, 0, 0)', '0px'])
  expect(await shownChat(page).box.evaluate((t) => t.matches(':focus-visible'))).toBe(true) // the global :focus-visible rule applies here, and the composer's field is exempt from it
  await shoot(page, e, 'empty', theme)

  // the owner's rectangle: with the field focused, no outline, no coloured spread, the composer's own border is the only change (main chat, empty chat, crew chat)
  const rect = () => page.locator(`${SHOWN_CHAT} .composer`).evaluate((c) => { const t = getComputedStyle(c.querySelector('textarea')!); const s = getComputedStyle(c); return { out: t.outlineStyle, tb: t.borderTopWidth, tshadow: t.boxShadow, cshadow: s.boxShadow, coutline: s.outlineStyle } })
  expect(await rect()).toEqual({ out: 'none', tb: '0px', tshadow: 'none', cshadow: 'none', coutline: 'none' })
  await page.locator('.rail').getByRole('button', { name: /^Crew/ }).first().click()
  await shownChat(page).box.focus()
  expect(await rect()).toEqual({ out: 'none', tb: '0px', tshadow: 'none', cshadow: 'none', coutline: 'none' })
  await shoot(page, e, 'crew', theme)

  // the global focus outline still shows on keyboard focus of other controls
  const plus = page.locator(`${SHOWN_CHAT} .composer .btn.ghost.icon`).first() // after the field now: the bottom row follows it
  await shownChat(page).box.focus()
  await page.keyboard.press('Tab') // keyboard focus, so :focus-visible applies
  expect(await plus.evaluate((b) => { const s = getComputedStyle(b); return [b.matches(':focus-visible'), s.outlineStyle, s.outlineWidth] })).toEqual([true, 'solid', '2px'])
  await call(e, 'DELETE', `/api/agents/${bot.id}`)
})
