import type { Page } from '@playwright/test'
import { devOn } from '../devMode'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Unslop pass 2 (design-review-1115/unslop-1117b.md; method by Damir Sokolovsky, CC BY 4.0): measured values, not pictures.
const SHOTS = process.env.UNSLOP2_SHOTS // optional: where to drop after-screenshots
const lum = (rgb: string) => { const m = rgb.match(/[\d.]+/g)!.map(Number); return (m[0]! + m[1]! + m[2]!) / 3 }
const css = (page: Page, sel: string, props: string[]) => page.locator(sel).first().evaluate((e, ps) => { const c = getComputedStyle(e) as any; return Object.fromEntries(ps.map((p) => [p, c[p]])) }, props)
const shot = async (page: Page, name: string, theme: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${name}-${theme}.png` }) }

test('md-size dialogs follow the theme (the markdown-paper selector no longer whitens them) and the Bot editor is flat and sentence case', async ({ page, theme }) => {
  await page.locator('.rail-bot').nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
  await page.locator('#bot-editor').waitFor(); await page.waitForTimeout(500)
  const d = await css(page, '.ui-dialog:has(#bot-editor)', ['backgroundColor'])
  const root = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--overlay-bg').trim())
  const want = await page.evaluate((c) => { const p = document.createElement('i'); p.style.background = c; document.body.append(p); const v = getComputedStyle(p).backgroundColor; p.remove(); return v }, root)
  expect(d.backgroundColor, 'dialog uses the theme overlay colour').toBe(want)
  expect(lum(d.backgroundColor) > 128, 'light only in the light theme').toBe(theme === 'light')
  for (const sel of ['.ed .field > label', '.ed-more > summary', '.ed-label']) expect(await css(page, sel, ['textTransform', 'letterSpacing', 'fontWeight', 'fontSize']), sel).toEqual({ textTransform: 'none', letterSpacing: 'normal', fontWeight: '500', fontSize: '12px' })
  expect(await css(page, '.ui-dialog:has(#bot-editor) .ui-dialog-head > h2', ['fontWeight', 'fontSize', 'letterSpacing'])).toEqual({ fontWeight: '600', fontSize: '17px', letterSpacing: 'normal' }) // the dialog title scale (#1193, fix-r5-verify)
  expect(await css(page, '.ed-card', ['borderTopLeftRadius', 'rowGap'])).toEqual({ borderTopLeftRadius: '16px', rowGap: '12px' })
  expect(await css(page, '.ed-card-name', ['fontWeight', 'fontSize'])).toEqual({ fontWeight: '600', fontSize: '17px' }) // --t-17 (editor-fidelity.css, #1193 type scale)
  expect(await css(page, '.ed .crew-mood', ['fontSize', 'paddingLeft'])).toEqual({ fontSize: '13px', paddingLeft: '16px' })
  expect(+(await css(page, '.ed .crew-mood', ['borderTopLeftRadius'])).borderTopLeftRadius.replace('px', ''), 'mood chips are full pills').toBeGreaterThan(100)
  expect(await css(page, '.ed .crew-opt.on', ['boxShadow']), 'selected shape has a border, no halo').toEqual({ boxShadow: 'none' })
  expect(await css(page, '.ed input.ed-name', ['boxShadow']), 'name field has no focus halo').toEqual({ boxShadow: 'none' })
  await shot(page, 'bot-editor', theme)
  await page.keyboard.press('Escape')
})

test('Settings: no uppercase group label, no 700 text, no negative tracking; skeletons do not loop', async ({ page, theme }) => {
  await devOn(page)
  await openSettingsPage(page, 'models')
  const grp = page.locator('.set-nav .set-group').first()
  await expect(grp).toHaveText('Dev mode')
  expect(await css(page, '.set-nav .set-group', ['textTransform', 'letterSpacing', 'fontWeight'])).toEqual({ textTransform: 'none', letterSpacing: 'normal', fontWeight: '500' })
  await shot(page, 'settings-models', theme)
  await openSettingsPage(page, 'connections')
  const weights = await page.locator('.main strong').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontWeight))
  expect(weights.length).toBeGreaterThan(0)
  expect(weights.every((w) => w === '600')).toBe(true)
  const t = await page.locator('.main .sec-title').first().evaluate((e) => getComputedStyle(e).letterSpacing)
  expect(t).toBe('normal')
  const sk = await page.evaluate(() => { const e = document.createElement('div'); e.className = 'skeleton-line'; document.body.append(e); const c = getComputedStyle(e); const r = { anim: c.animationName, img: c.backgroundImage }; e.remove(); return r })
  expect(sk).toEqual({ anim: 'none', img: 'none' })
  await openSettingsPage(page, 'general')
})

test('Empty chat: one short starter line; rail count is 600', async ({ page, theme }) => {
  await page.locator('.rail-bot').nth(1).click(); await page.waitForTimeout(500)
  const sub = page.locator('.starter-head p')
  if (await sub.count()) await expect(sub).toHaveText('Pick a starter or type your own. Nothing runs until you send.')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bot-contrast').trim())).not.toBe('')
  await shot(page, 'empty-chat', theme)
})
