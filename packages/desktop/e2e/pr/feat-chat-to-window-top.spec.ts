import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab, setLayout } from '../stage'

// The chat runs to the window's top edge, under the Bot pill; the Stage keeps its tabs above it. The New tab's shortcuts are one row.
const top = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top))

test('chat text scrolls to the window top, with and without the Stage', async ({ page, env }, info) => {
  await page.locator('.rail .rail-bot').nth(1).click()
  const id = await page.locator('.rail .rail-bot').nth(1).getAttribute('data-id')
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  for (let i = 0; i < 12; i++) await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text: `Top edge message ${i + 1}: a line long enough to wrap across the chat column so that there is plenty to scroll through here. ${'more words '.repeat(30)}` }) })
  await expect(page.getByText('Top edge message 12', { exact: false }).first()).toBeVisible({ timeout: 60_000 })
  await setLayout(page, 'hidden')
  const chat = page.locator('.cs-chat .transcript:visible')
  await expect.poll(() => top(page, '.cs-chat .transcript:visible')).toBeLessThanOrEqual(1)
  // at rest at the very start, nothing sits under the row or in the fade
  await chat.evaluate((e) => { e.scrollTop = 0 })
  expect(await chat.evaluate((e) => parseFloat(getComputedStyle(e).paddingTop))).toBeGreaterThanOrEqual(56)
  await chat.evaluate((e) => { e.scrollTop = e.scrollHeight / 2 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: info.outputPath('chat-hidden.png') })
  // the pill is still what a click at its place hits
  expect(await page.locator('.top-rail .chat-id').evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)

  await openNewTab(page)
  await expect(page.locator('.chat-stage')).toHaveAttribute('data-stage', 'on')
  await page.waitForTimeout(500)
  await page.screenshot({ path: info.outputPath('chat-split.png') })
  if (!(await page.locator('.chat-stage').getAttribute('data-narrow'))) {
    expect(await top(page, '.cs-chat .transcript:visible')).toBeLessThanOrEqual(1)
    expect(await top(page, '.stage')).toBeGreaterThanOrEqual(39) // below its tabs
  }
})

test('New tab shortcuts stay on one row, narrow or wide', async ({ page }, info) => {
  await page.evaluate(() => localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: Array.from({ length: 8 }, (_, i) => ({ title: `Site ${i + 1}`, url: `https://s${i + 1}.test/` })), hidden: [], off: [] })))
  try {
    await page.reload(); await page.locator('.rail').waitFor()
    await page.locator('.rail .rail-bot').nth(1).click()
    await openNewTab(page)
    const tiles = page.locator('.ntp-sec[data-id="shortcuts"] .ntp-tilewrap:visible')
    await expect(tiles).toHaveCount(5)
    const tops = () => tiles.evaluateAll((l) => new Set(l.map((e) => Math.round(e.getBoundingClientRect().top))).size)
    expect(await tops()).toBe(1)
    await page.screenshot({ path: info.outputPath('newtab.png') })
    await page.locator('.ntp-tiles').first().evaluate((e) => { (e as HTMLElement).style.width = '320px' })
    expect(await tops()).toBe(1)
  } finally { await page.evaluate(() => localStorage.removeItem('boathouse.ntp')) }
})
