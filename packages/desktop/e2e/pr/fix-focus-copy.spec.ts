import { expect, test } from '../fixtures'

/** fix/focus-copy (F17, F18, F28 copy + unslop 3): measured values. */
test('splitters show a 2px focus ring', async ({ page }) => {
  await page.keyboard.press('Tab') // keyboard modality, so :focus-visible applies
  const r = await page.locator('.splitter').first().evaluate((e) => { (e as HTMLElement).focus(); const c = getComputedStyle(e); return { w: c.outlineWidth, s: c.outlineStyle } })
  expect(r).toEqual({ w: '2px', s: 'solid' })
})

test('hit targets are at least 24px: rail headings, reaction buttons, link buttons, attachment remove', async ({ page }) => {
  await page.locator('.rail-bot').first().click()
  await page.locator('.composer textarea').first().fill('hi')
  await page.keyboard.press('Enter')
  await page.locator('.msg').first().hover()
  const h = await page.evaluate(() => {
    const size = (e: Element) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }
    const hit = (e: Element) => { const r = e.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; return [[-12, 0], [12, 0], [0, -12], [0, 12]].every(([dx, dy]) => { const t = document.elementFromPoint(cx + dx!, cy + dy!); return !!t && (e === t || e.contains(t)) }) }
    const att = Object.assign(document.createElement('div'), { className: 'attachment', innerHTML: '<button aria-label="Remove">x</button>' }); att.style.cssText = 'position:fixed;left:300px;top:300px;width:60px;height:60px;z-index:999'; document.body.append(att)
    const link = Object.assign(document.createElement('button'), { className: 'link-btn', textContent: 'Install' }); link.style.cssText = 'position:fixed;left:500px;top:300px;z-index:999'; document.body.append(link)
    const head = document.querySelector('.rail-head')!
    const react = [...document.querySelectorAll('.reaction-bar button')]
    return { head: size(head)[1]!, react: react.map((b) => size(b)), attHit: hit(att.querySelector('button')!), link: size(link)[1]! }
  })
  expect(h.head).toBeGreaterThanOrEqual(24)
  expect(h.react.length).toBeGreaterThan(0)
  for (const [w, hh] of h.react) { expect(w).toBeGreaterThanOrEqual(24); expect(hh).toBeGreaterThanOrEqual(24) }
  expect(h.attHit).toBe(true)
  expect(h.link).toBeGreaterThanOrEqual(24)
})

test('labels are sentence case 12px/500; the primary button is 500; menu copy is plain', async ({ page }) => {
  const head = await page.locator('.rail-head').first().evaluate((e) => { const c = getComputedStyle(e); return { tt: c.textTransform, fs: c.fontSize, fw: c.fontWeight, ls: c.letterSpacing } })
  expect(head).toEqual({ tt: 'none', fs: '12px', fw: '500', ls: 'normal' })
  expect(await page.evaluate(() => { const b = Object.assign(document.createElement('button'), { className: 'btn primary', textContent: 'x' }); document.body.append(b); return getComputedStyle(b).fontWeight })).toBe('500')
  await page.locator('.rail-bot').nth(1).click({ button: 'right' })
  const menu = page.getByRole('menu').first()
  await expect(menu.getByRole('menuitem', { name: 'Archive Bot…' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Merge into another Bot…' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^(Archive|Replace)…$/ })).toHaveCount(0)
})
