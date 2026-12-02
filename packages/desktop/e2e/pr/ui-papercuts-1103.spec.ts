import { expect, test } from '../fixtures'

// The rail's small type (rail-fidelity.css): the count bubble 11px, the crew label 12px.
const SIZE: Record<string, string> = { '.rail-count': '11px', '.rail-label': '12px' }

/** Computed font size of each small rail rule that is on screen, and a clip check on each. */
async function check(page: import('@playwright/test').Page) {
  await page.locator('.rail').first().waitFor()
  const seen = await page.evaluate((sels) => {
    const out: Record<string, { fs: string; clipped: boolean; n: number }> = {}
    for (const sel of sels) {
      const els = [...document.querySelectorAll<HTMLElement>(sel)]
      if (!els.length) continue
      out[sel] = { n: els.length, fs: getComputedStyle(els[0]!).fontSize, clipped: els.some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) }
    }
    return out
  }, Object.keys(SIZE))
  for (const [sel, v] of Object.entries(seen)) { expect(v.fs, sel).toBe(SIZE[sel]); expect(v.clipped, `${sel} clips`).toBe(false) }
  return seen
}

test('rail small type is sized per the mockup and does not clip', async ({ page }) => {
  const seen = await check(page)
  expect(Object.keys(seen).length).toBeGreaterThan(0)
})
