import { expect, test } from '../fixtures'

const OUT = '/Users/natejly/.claude/jobs/bdcbf2d6/tmp/ui'

/** Computed font sizes of the raised rail rules, and a clip check on each one that is on screen. */
async function check(page: import('@playwright/test').Page, shot: string) {
  await page.locator('.rail').first().waitFor()
  const seen = await page.evaluate(() => {
    const out: Record<string, { fs: string; clipped: boolean; n: number }> = {}
    for (const sel of ['.rail-badge', '.folder-more', '.rail-label', '.rail-head']) {
      const els = [...document.querySelectorAll<HTMLElement>(sel)]
      if (!els.length) continue
      out[sel] = { n: els.length, fs: getComputedStyle(els[0]!).fontSize, clipped: els.some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) }
    }
    return out
  })
  for (const [sel, v] of Object.entries(seen)) { expect(v.fs, sel).toBe('12px'); expect(v.clipped, `${sel} clips`).toBe(false) }
  await page.screenshot({ path: `${OUT}/${shot}.png` })
  return seen
}

test('rail small type is 12px and does not clip, narrow and wide', async ({ page }) => {
  test.setTimeout(90_000)
  const narrow = await check(page, 'rail-narrow')
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '280'))
  await page.reload()
  await page.locator('.rail.wide').waitFor()
  const wide = await check(page, 'rail-wide')
  console.log('rail rules seen', JSON.stringify({ narrow, wide }))
  expect(Object.keys(narrow).length + Object.keys(wide).length).toBeGreaterThan(0)
})
