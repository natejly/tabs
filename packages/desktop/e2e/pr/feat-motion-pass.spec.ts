import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// avatar.css and downloads.css are lazy chunks (not on the page until their surface mounts), so those rules are checked in source.
const css = (rel: string) => readFileSync(join(import.meta.dirname, '../../src/renderer/src', rel), 'utf8')

// Motion pass: one ease-out curve, keyboard-driven changes stay still, reduced motion keeps fades and spinners.
const probe = (page: Page, html: string, sel: string, prop: string) => page.evaluate(([h, s, p]) => {
  const host = document.createElement('div'); host.className = 'motion-probe'; host.innerHTML = h; document.body.appendChild(host)
  const v = getComputedStyle(host.querySelector(s)!).getPropertyValue(p); host.remove(); return v.trim()
}, [html, sel, prop] as const)

test('one UI curve: --ease-out is the strong ease-out, and --ease follows it', async ({ page }) => {
  const v = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--ease-out').trim(), s.getPropertyValue('--ease').trim()] })
  expect(v[0]).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
  expect(v[1]).toBe(v[0])
})

test('palette selection does not slide under the arrow keys', async ({ page }) => {
  const t = await probe(page, '<ul class="palette-list"><li class="sel">a</li></ul>', 'li', 'transform')
  expect(t).toBe('none')
  expect(await probe(page, '<ul class="palette-list"><li class="sel">a</li></ul>', 'li', 'transition-property')).not.toContain('transform')
})

test('keyboard-driven chat switch: the rail avatar does not hop', () => {
  expect(css('plugins/avatar/avatar.css')).toMatch(/html\[data-input='key'\] \.ava-rail\[data-bounce\] \{ animation: none; \}/)
})

test('view-transition morphs settle on the snappy spring, not the bouncy one', async ({ page }) => {
  const rule = await page.evaluate(() => {
    for (const sh of [...document.styleSheets]) { try { for (const r of [...sh.cssRules]) if (r.cssText.startsWith('::view-transition-group(*)')) return r.cssText } catch { /* cross-origin */ } }
    return ''
  })
  expect(rule).toContain('--spring-snappy')
})

test('thought bubble never starts from scale(0); the downloads bar slides on translate', async ({ page }) => {
  const kf = await page.evaluate(() => {
    const out: Record<string, string> = {}
    for (const sh of [...document.styleSheets]) { try { for (const r of [...sh.cssRules]) if (r instanceof CSSKeyframesRule && (r.name === 'pop' || r.name === 'dl-slide')) out[r.name] = r.cssText } catch { /* cross-origin */ } }
    return out
  })
  expect(kf.pop).toBeTruthy(); expect(kf.pop).not.toMatch(/scale\(0\)/)
  const dl = css('components/downloads.css').match(/@keyframes dl-slide \{[^\n]*/)?.[0] ?? ''
  expect(dl).toContain('translate'); expect(dl).not.toContain('margin')
})

test.describe('reduced motion', () => {
  test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }) })
  test('spinners keep turning and first-time fades survive; movement is gone', async ({ page }) => {
    expect(await probe(page, '<span class="spinner"></span>', '.spinner', 'animation-name')).toBe('spin')
    expect(await probe(page, '<div class="greet-ava"></div>', '.greet-ava', 'animation-name')).toBe('fade')
    expect(await probe(page, '<div class="greet-opt"></div>', '.greet-opt', 'transform')).toBe('none')
  })
})
