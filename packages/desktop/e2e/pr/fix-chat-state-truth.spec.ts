import { mkdirSync } from 'node:fs'
import { test, expect } from '../fixtures'

// fix/chat-state-truth through the dev `#chat-states` gallery: refs never reach approval copy, the done dot is neutral, a lone failure is named, the approval placeholder matches the card.
const SHOTS = process.env.CHAT_TRUTH_SHOTS ?? 'e2e/pr/shots/fix-chat-state-truth'
const STATES = ['approval-pending', 'approval-placeholder', 'approval-placeholder-resolved', 'approval-browser-named', 'approval-browser-legacy', 'approval-browser-legacy-chrome', 'tool-group-red-bot', 'tool-group-failed', 'tool-group-failed-many']

test('chat state truth: no refs, neutral done dot, named failure, stable approval height', async ({ page }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'large-dark and small-light only')
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  await expect(page.locator('#chat-states')).toBeVisible()
  const sec = (id: string) => page.locator(`main > section[data-state="${id}"]`)

  // 1. No ref in any approval text; the resolved lines read as plain steps.
  await expect(sec('approval-browser-named').locator('.approval-line')).toBeVisible()
  const approvalText = await page.locator('main .approval').allInnerTexts()
  expect(approvalText.length).toBeGreaterThan(5)
  for (const t of approvalText) expect(t).not.toMatch(/\[e?\d+\]/)
  await expect(sec('approval-browser-named').locator('.approval-line')).toHaveText('✓ Approved: Click "Send request" on 127.0.0.1')
  await expect(sec('approval-browser-legacy').locator('.approval-line')).toHaveText('✓ Approved: Click on 127.0.0.1')

  await expect(sec('approval-browser-legacy-chrome').locator('.approval-line')).toHaveText('✓ Approved: Click on example.com')

  // 2. Done dot is neutral on a red Bot; failed stays --bad.
  const rgb = (css: string) => page.evaluate((c) => { const d = document.createElement('i'); d.style.background = c; document.body.append(d); const v = getComputedStyle(d).backgroundColor; d.remove(); return v }, css)
  const red = await rgb('#e5484d'), bad = await rgb('var(--bad)')
  const dots = sec('tool-group-red-bot').locator('.tool-dot')
  await expect(dots).toHaveCount(2)
  const bg = (i: number) => dots.nth(i).evaluate((el) => getComputedStyle(el).backgroundColor)
  const done = await bg(0), failed = await bg(1)
  expect(done).not.toBe(red); expect(done).not.toBe(bad)
  expect(failed).toBe(bad)

  // 3. One failure is named in the collapsed header; two stay a count.
  const badge = sec('tool-group-failed').locator('.tool-group-head .badge.bad')
  await expect(badge).toHaveText('pnpm migrate failed')
  await expect(badge).toHaveAttribute('title', 'pnpm migrate failed')
  await expect(sec('tool-group-failed-many').locator('.tool-group-head .badge.bad')).toHaveText('2 failed')

  // 4. The placeholder is as tall as the real collapsed pending card, and the resolved one as tall as the one-liner.
  const h = async (id: string, css: string) => (await sec(id).locator(css).first().boundingBox())!.height
  expect(Math.abs((await h('approval-placeholder', '.approval')) - (await h('approval-pending', '.approval')))).toBeLessThanOrEqual(2)
  expect(Math.abs((await h('approval-placeholder-resolved', '.approval')) - (await h('approval-approved', '.approval')))).toBeLessThanOrEqual(2)

  mkdirSync(SHOTS, { recursive: true })
  for (const id of STATES) { await sec(id).scrollIntoViewIfNeeded(); await sec(id).screenshot({ path: `${SHOTS}/${info.project.name}-${id}.png` }) }
  expect(errors).toEqual([])
  await page.evaluate(() => { location.hash = '' })
  await page.reload()
})
