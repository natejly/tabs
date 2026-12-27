import { expect, test } from '../fixtures'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Motion follow-ups: progress bars scale instead of re-laying out, the tool-group stagger runs only on the owner's open,
// the Bot loop parks when no Bot is on screen, and Presence unmounts when its CSS fade ends.
const src = (rel: string) => readFileSync(join(import.meta.dirname, '../../src/renderer/src', rel), 'utf8')

const gallery = async (page: Page) => {
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  await expect(page.locator('#chat-states')).toBeVisible()
}
test.afterEach(async ({ page }) => {
  if (await page.evaluate(() => location.hash === '#chat-states')) { await page.evaluate(() => { location.hash = '' }); await page.reload(); await page.locator('.rail').waitFor() }
})

test('progress bars fill with scaleX from --p, not width', async ({ page }) => {
  const t = await page.evaluate(() => {
    const p = document.createElement('div'); p.className = 'progress'; p.style.width = '200px'
    p.innerHTML = '<div class="progress-bar" style="--p: .5"></div>'; document.body.appendChild(p)
    const s = getComputedStyle(p.firstElementChild!); const v = [s.transform, s.transitionProperty, s.width]; p.remove(); return v
  })
  expect(t[0]).toBe('matrix(0.5, 0, 0, 1, 0, 0)')
  expect(t[1]).toBe('transform')
  expect(t[2]).toBe('200px')
  for (const f of ['components/downloads.css', 'plugins/chromeimport/chromeimport.css', 'plugins/genui/genui.css']) expect(src(f)).not.toMatch(/transition: width/)
})

test('tool group: rows stagger while it opens, then a streamed-in row would show at once', async ({ page }) => {
  await gallery(page)
  const sec = page.locator('section[data-state="tool-group-done"]')
  await page.evaluate(() => document.documentElement.setAttribute('data-input', 'pointer'))
  await sec.locator('.tool-group-head').click()
  const col = sec.locator('.collapse').first()
  await expect(col).toHaveClass(/opening/)
  expect(await sec.locator('.tool-group-body > *').nth(1).evaluate((e) => getComputedStyle(e).animationDelay)).toBe('0.03s')
  await expect(col).not.toHaveClass(/opening/, { timeout: 2000 }) // the opening window closes
  // after it: rows carry no delay, so one that streams in shows straight away
  expect(await sec.locator('.tool-group-body > *').nth(1).evaluate((e) => getComputedStyle(e).animationDelay)).toBe('0s')
})

test('tool group opened from the keyboard does not animate its rows', async ({ page }) => {
  await gallery(page)
  const sec = page.locator('section[data-state="tool-group-done"]')
  await sec.locator('.tool-group-head').focus()
  await page.keyboard.press('Enter')
  await expect(sec.locator('.collapse').first()).toHaveClass(/open/)
  expect(await page.evaluate(() => document.documentElement.dataset.input)).toBe('key')
  // by keyboard the row's animation starts where it ends (never switched off: giving it back would replay it)
  expect(await sec.locator('.tool-group-body > *').first().evaluate((e) => { const s = getComputedStyle(e); return [s.getPropertyValue('--view-from').trim(), s.getPropertyValue('--view-rise').trim()] })).toEqual(['1', '0px'])
})

test('Presence unmounts on its CSS fade token, and the Bot loop parks off screen', () => {
  expect(src('components/Presence.tsx')).toMatch(/motionMs\('--dur-1'/)
  expect(src('components/crewmate/ticker.ts')).toMatch(/for \(const i of insts\) if \(i\.visible\) \{ raf = requestAnimationFrame\(tick\); return \}/)
})
