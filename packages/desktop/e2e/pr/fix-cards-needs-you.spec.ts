import { writeFileSync } from 'node:fs'
import { call, shoot } from '../chatfix'
import { expect, setMainSize, test } from '../fixtures'

const openBot = async (page: import('@playwright/test').Page, name: string) => {
  await page.locator('.rail').getByRole('button', { name, exact: true }).click()
  await page.locator('.composer textarea').waitFor()
}

test('needs-you card, failure copy, resolved line with Undo, doc cards with previews', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  writeFileSync(e.fakeScript, JSON.stringify({ 'cn-write': { match: 'cn write', tool: 'box_write_file', input: { path: 'ux.txt', content: 'hello' } }, 'cn-short': { match: 'cn short', tool: '', input: {}, reply: 'Short reply.' } }))
  const bot = await call(e, 'POST', '/api/agents', { name: 'Card Bot', plugins: ['computer'] })
  await call(e, 'PATCH', `/api/agents/${bot.id}`, { plugins: ['computer'] })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(e.app, page, 1440, 900)
  await openBot(page, 'Card Bot')
  const area = page.locator('.composer textarea')
  await area.fill('cn write'); await area.press('Enter')
  const card = page.locator('.approval:not(.resolved)')
  await expect(card).toBeVisible({ timeout: 30_000 })

  // pending card: 720 wide, radius 12, 3px amber bar, title + one summary line, neutral Approve, no key hints at rest
  await page.locator('.chat-bar, .chat-head').first().evaluate((el) => (el as HTMLElement).blur?.())
  await area.evaluate((t) => (t as HTMLElement).blur())
  const m = await card.evaluate((c) => {
    const s = getComputedStyle(c), bar = getComputedStyle(c, '::before'), ap = c.querySelector('.btn.primary') as HTMLElement, a = getComputedStyle(ap)
    const kbd = c.querySelector('.approval-actions .kbd') as HTMLElement
    const sub = c.querySelector('.approval-one') as HTMLElement | null
    return { w: c.getBoundingClientRect().width, r: s.borderTopLeftRadius, bar: [bar.width, bar.backgroundColor], apBg: a.backgroundColor, apH: ap.getBoundingClientRect().height, kbd: kbd ? getComputedStyle(kbd).display : 'none', oneLine: sub ? [getComputedStyle(sub).whiteSpace, sub.getBoundingClientRect().height] : null, text: (c.querySelector('.approval-title') as HTMLElement).innerText, eyebrow: !!c.querySelector('.approval-eyebrow'), details: c.querySelectorAll('.approval-details').length, tech: c.querySelectorAll('.pres-tech').length, bot: getComputedStyle(document.documentElement).getPropertyValue('--text') }
  })
  expect(m.w).toBe(720); expect(m.r).toBe('12px'); expect(m.bar[0]).toBe('3px')
  expect(m.bar[1]).not.toBe('rgba(0, 0, 0, 0)')
  expect(m.apH).toBe(32); expect(m.kbd).toBe('none')
  expect(m.eyebrow).toBe(false); expect(m.tech).toBe(0); expect(m.details).toBeLessThanOrEqual(1)
  expect(m.oneLine?.[0]).toBe('nowrap'); expect(m.oneLine?.[1]).toBeLessThanOrEqual(20)
  // Approve is the ink colour, not the Bot colour
  expect(m.apBg).toBe(await page.evaluate(() => { const d = document.createElement('i'); d.style.color = 'var(--text)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }))
  await card.focus()
  await expect(card.locator('.approval-actions .kbd').first()).toBeVisible() // hints appear with focus
  await shoot(page, e, 'needs-you', theme)

  // approve: the write fails (no box in the test server): the card says what failed, not "Done." next to "Partly done"
  await card.getByRole('button', { name: /^Approve/ }).click()
  const handoff = page.locator('.wg-card, [data-testid="widget-card"]').filter({ hasText: /failed/i }).first()
  await expect(handoff).toBeVisible({ timeout: 30_000 })
  await expect(handoff).toContainText("Didn't finish")
  await expect(handoff).not.toContainText('Partly done')
  await expect(handoff).toContainText(/ux\.txt.*failed:/)
  await shoot(page, e, 'failed', theme)

  // deny a second write: one resolved line with Undo, no card
  await area.fill('cn write'); await area.press('Enter')
  const second = page.locator('.approval:not(.resolved)')
  await expect(second).toBeVisible({ timeout: 30_000 })
  await second.getByRole('button', { name: /^Not now/ }).click()
  const row = page.locator('.approval.resolved .approval-row').last()
  await expect(row).toContainText('Denied')
  await expect(row.locator('.approval-undo')).toHaveText('Undo')
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(24)
  await shoot(page, e, 'resolved', theme)

  // doc cards in a sent message: a real excerpt for md and csv, a 56px chip row when there is nothing to show
  await area.click()
  await page.locator('.composer input[type="file"]').setInputFiles([
    { name: 'q3-summary.md', mimeType: 'text/markdown', buffer: Buffer.from('# Q3 summary\n\nRevenue grew 12% while costs stayed flat.\n') },
    { name: 'vendors.csv', mimeType: 'text/csv', buffer: Buffer.from('vendor,amount\nMeridian Freight,1200\nNorth Dock,830\n') },
    { name: 'blank.txt', mimeType: 'text/plain', buffer: Buffer.from('  \n') },
  ])
  await page.waitForTimeout(800)
  await area.fill('cn short'); await area.press('Enter')
  const cards = page.locator('.doc-cards .doc-card')
  await expect(cards).toHaveCount(3, { timeout: 30_000 })
  await expect(cards.nth(0).locator('.doc-excerpt')).toContainText('Q3 summary', { timeout: 15_000 })
  await expect(cards.nth(1).locator('.doc-excerpt')).toContainText('Meridian Freight')
  expect((await cards.nth(0).boundingBox())!.height).toBeGreaterThan(100)
  await expect(cards.nth(2).locator('.file-thumb')).toHaveCount(0) // nothing to preview: no blank picture
  expect((await cards.nth(2).boundingBox())!.height).toBeLessThanOrEqual(64)
  await shoot(page, e, 'doc-cards', theme)
  await call(e, 'DELETE', `/api/agents/${bot.id}`)
})
