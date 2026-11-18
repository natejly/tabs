import { expect, test } from '../fixtures'

// The rail's small type (rail-fidelity.css): the section legend and head are 12px sentence case since the rail rework (92272219, 6f7087e6), the count bubble 11px, the crew label 12px.
const SIZE: Record<string, string> = { '.rail-count': '11px', '.rail-legend': '12px', '.rail-head': '12px', '.rail-label': '12px' }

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

test('rail small type is sized per the mockup and does not clip, narrow and wide', async ({ page }) => {
  test.setTimeout(90_000)
  const narrow = await check(page)
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const wide = await check(page)
  console.log('rail rules seen', JSON.stringify({ narrow, wide }))
  expect(Object.keys(narrow).length + Object.keys(wide).length).toBeGreaterThan(0)
})
