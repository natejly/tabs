import { expect, test, SHOWN_CHAT } from '../fixtures'

/** fix/menus-dialogs (F10, F11, F12, F24 + unslop 1): measured values from design-review-1115/decisions.md. */
const css = (page: import('@playwright/test').Page, sel: string, props: string[]) =>
  page.locator(sel).first().evaluate((e, p) => { const c = getComputedStyle(e); return Object.fromEntries(p.map((k) => [k, c.getPropertyValue(k)])) }, props)

test('halted banner is a row at the top that leaves the message box where it is; Resume is a 32px r6 primary', async ({ page, env }) => {
  const top = () => page.locator(`${SHOWN_CHAT} .composer`).first().evaluate((e) => Math.round(e.getBoundingClientRect().top))
  const before = await top()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('stop all')
  await page.getByRole('option', { name: /^Stop all\b/ }).first().click()
  const banner = page.locator('.halted-banner')
  await expect(banner).toBeVisible()
  expect(await css(page, '.halted-banner', ['position'])).toEqual({ position: 'relative' }) // in the column, so it lies over nothing
  expect(await banner.evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBeGreaterThanOrEqual(40)
  expect(await top()).toBe(before)
  const resume = banner.getByRole('button', { name: 'Resume' })
  expect(await resume.evaluate((e) => [e.getBoundingClientRect().height, getComputedStyle(e).borderTopLeftRadius])).toEqual([32, '6px'])
  await resume.click()
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^Resume \d+ routine/ })
  if (await confirm.isVisible({ timeout: 1500 }).catch(() => false)) await confirm.click()
  await expect(banner).toHaveCount(0)
  void env
})

test('model picker: bounded, above the composer, plain words, Esc closes', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  const trigger = page.locator('.mp-trigger').first()
  await trigger.click()
  const pop = page.locator('.mp-card')
  await expect(pop).toBeVisible()
  await page.waitForTimeout(300)
  const m = await pop.evaluate((e) => { const r = e.getBoundingClientRect(); const c = document.querySelector('.cs-chat .chat:not([hidden] *) .composer')!.getBoundingClientRect(); return { w: r.width, h: r.height, gap: c.top - r.bottom, radius: getComputedStyle(e).borderTopLeftRadius } })
  expect(m.w).toBeLessThanOrEqual(560) // 420 + the effort column (#1076)
  expect(m.h).toBeLessThanOrEqual(360)
  expect(m.gap).toBeGreaterThanOrEqual(0) // not over the composer
  expect(m.radius).toBe('16px')
  expect(await css(page, '.mp-search', ['border-top-left-radius'])).toEqual({ 'border-top-left-radius': '8px' })
  expect(await pop.innerText()).not.toMatch(/API key|Claude Code \d/)
  await page.locator('.mp-search').blur()
  await trigger.focus()
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
})

test('dialog 16 / 24 / widths, menu 16 / 8 / 32 / 8, control radius 8, segmented never wraps', async ({ page }) => {
  // dialog: New crew (Modal, size md)
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // crews are Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'New crew' })
  await expect(dlg).toBeVisible()
  await page.waitForTimeout(300)
  const d = await dlg.evaluate((e) => {
        const btn = e.querySelector('.ui-dialog-foot button')!
    const inp = e.querySelector('input[type=text], input:not([type])') as HTMLElement | null
    return {
      radius: getComputedStyle(e).borderTopLeftRadius, width: Math.round(e.getBoundingClientRect().width),
      pad: getComputedStyle(e).paddingLeft, padTop: getComputedStyle(e).paddingTop,
      btnH: btn.getBoundingClientRect().height, btnR: getComputedStyle(btn).borderTopLeftRadius, inpR: inp ? getComputedStyle(inp).borderTopLeftRadius : '8px',
    }
  })
  expect(d).toMatchObject({ radius: '16px', pad: '24px', padTop: '24px', btnH: 32, btnR: '8px', inpR: '8px' })
  expect([400, 520, 720]).toContain(d.width)
  await page.keyboard.press('Escape')
  // menu: rail context menu
  await page.locator('.rail-bot').first().click({ button: 'right' })
  await expect(page.getByRole('menu').first()).toBeVisible()
  await page.waitForTimeout(300)
  const m = await page.getByRole('menu').first().evaluate((e) => {
    const c = getComputedStyle(e); const it = e.querySelector('[role=menuitem]')!; const ic = getComputedStyle(it)
    return { radius: c.borderTopLeftRadius, pad: c.paddingLeft, itemH: it.getBoundingClientRect().height, itemR: ic.borderTopLeftRadius, bf: c.backdropFilter }
  })
  expect(m).toEqual({ radius: '16px', pad: '8px', itemH: 32, itemR: '8px', bf: 'none' })
  await page.keyboard.press('Escape')
  // segmented control: long labels stay on one line inside 255px
  const seg = await page.evaluate(() => {
    const s = Object.assign(document.createElement('div'), { className: 'seg', innerHTML: '<button aria-pressed="true">Ask first</button><button>Auto (review, then act)</button><button>Act on its own</button>' })
    s.style.width = '255px'; document.body.append(s)
    const b = [...s.querySelectorAll('button')]
    return { wrap: b.map((x) => getComputedStyle(x).whiteSpace), h: b.map((x) => x.getBoundingClientRect().height), r: getComputedStyle(b[0]!).borderTopLeftRadius, sr: getComputedStyle(s).borderTopLeftRadius }
  })
  expect(seg.wrap).toEqual(['nowrap', 'nowrap', 'nowrap'])
  expect(seg.h).toEqual([26, 26, 26])
  expect([seg.r, seg.sr]).toEqual(['8px', '12px'])
  // primary button: flat near-ink fill, 8px
  expect(await page.evaluate(() => { const b = Object.assign(document.createElement('button'), { className: 'btn primary', textContent: 'x' }); document.body.append(b); const c = getComputedStyle(b); return [c.borderTopLeftRadius, c.backgroundImage, c.boxShadow] })).toEqual(['8px', 'none', 'none'])
})

test('no glass: highlight and backdrop blur are gone outside the Quick panel and the top rail; scale tokens', async ({ page }) => {
  const t = await page.evaluate(() => { const c = getComputedStyle(document.documentElement); const bf = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e).backdropFilter; return s && s !== 'none' && !e.closest('.top-rail, .tr-tabs, .tr-tab, [class*="browserstrip"], [class*="bstrip"]') /* glass on the top rail and tabs is the owner's call (#920) */ }).map((e) => e.className || e.tagName); return { xl: c.getPropertyValue('--radius-xl').trim(), panel: c.getPropertyValue('--radius-panel').trim(), bf, main: getComputedStyle(document.querySelector('.main')!).borderTopLeftRadius } })
  expect(t).toEqual({ xl: '16px', panel: '16px', bf: [], main: '16px' })
})
