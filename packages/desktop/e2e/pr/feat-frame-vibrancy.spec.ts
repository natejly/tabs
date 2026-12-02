import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'

// The window frame (the Bot rail and the margin around the inset panel) is a tint over native vibrancy; the inset panel stays solid.
// Playwright cannot capture the native NSVisualEffectView, so the screenshots put a fake wallpaper behind the transparent page: they show the tint, not the OS blur.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/frame-vibrancy'
const alpha = (c: string): number => { const m = c.match(/\/\s*([\d.]+)\)$/) ?? c.match(/^rgba\(.*,\s*([\d.]+)\)$/); return m ? Number(m[1]) : 1 }

test('frame vibrancy: .app is a translucent tint over vibrancy, the panel and Bot rail text stay solid, Reduce Transparency paints it opaque', async ({ page, theme, size: vp }) => {
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().waitFor()
  await page.locator('.rail .rail-bot').first().click() // a Bot's chat, not the start screen
  const vibrant = await page.evaluate(() => document.documentElement.classList.contains('vibrant'))
  test.skip(!vibrant, 'native vibrancy is macOS only (and off under Reduce Transparency)')
  const bg = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor)
  const a = alpha(await bg('.app'))
  expect(a).toBeGreaterThanOrEqual(0.5)
  expect(a).toBeLessThanOrEqual(0.8) // translucent, not the old opaque frame
  expect(alpha(await bg('.main'))).toBe(1) // the inset panel is solid
  expect(alpha(await bg('.rail'))).toBe(0) // the rail adds no second tint
  expect(await bg('body')).toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
  // Fallback: the Reduce Transparency rule makes the frame the opaque frame colour again.
  const fallback = await page.evaluate(() => {
    for (const sheet of [...document.styleSheets]) for (const r of [...sheet.cssRules]) {
      if (r instanceof CSSMediaRule && /prefers-reduced-transparency/.test(r.conditionText)) for (const c of [...r.cssRules]) if (c instanceof CSSStyleRule && c.selectorText === 'html.vibrant .app') return c.style.getPropertyValue('background')
    }
    return ''
  })
  expect(fallback).toBe('var(--glass-rail-bg)')
  // Screenshots over a fake wallpaper: white, black and a busy one.
  const wall: Record<string, string> = {
    white: '#ffffff', black: '#000000',
    busy: 'repeating-conic-gradient(#ff3b30 0 15deg, #ffffff 0 30deg, #0a84ff 0 45deg, #000000 0 60deg)',
  }
  for (const [name, css] of Object.entries(wall)) {
    await page.evaluate((c) => { let w = document.getElementById('__wall'); if (!w) { w = document.createElement('div'); w.id = '__wall'; document.body.prepend(w) } w.style.cssText = `position:fixed;inset:0;z-index:-1;background:${c}` }, css)
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${name}-${theme}.png` })
  }
  await page.evaluate(() => document.getElementById('__wall')?.remove())
})
