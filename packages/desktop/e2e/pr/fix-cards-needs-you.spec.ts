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

  // pending card: 960 wide, radius 12, 3px amber bar, title + one summary line, neutral Approve, no key hints at rest
  await area.evaluate((t) => (t as HTMLElement).blur())
  const m = await card.evaluate((c) => {
    const s = getComputedStyle(c), bar = { width: s.backgroundSize.split(',')[0]!.trim(), backgroundColor: /linear-gradient\((rgba?\([^)]*\))/.exec(s.backgroundImage)?.[1] ?? 'rgba(0, 0, 0, 0)' }, /* the bar is a 3px left layer of the card's own background (no pseudo-element) */ ap = c.querySelector('.ui-btn.primary') as HTMLElement, a = getComputedStyle(ap)
    const kbd = c.querySelector('.approval-actions .kbd') as HTMLElement
    const sub = c.querySelector('.approval-one') as HTMLElement | null
    return { w: c.getBoundingClientRect().width, r: s.borderTopLeftRadius, bar: [bar.width, bar.backgroundColor], apBg: a.backgroundColor, apH: ap.getBoundingClientRect().height, kbd: kbd ? getComputedStyle(kbd).display : 'none', oneLine: sub ? [getComputedStyle(sub).whiteSpace, sub.getBoundingClientRect().height] : null, text: (c.querySelector('.approval-title') as HTMLElement).innerText, eyebrow: !!c.querySelector('.approval-eyebrow'), details: c.querySelectorAll('.approval-details').length, tech: c.querySelectorAll('.pres-tech').length, bot: getComputedStyle(document.documentElement).getPropertyValue('--text') }
  })
  // the write's content is visible inline, in monospace, without opening Details; the path is on the summary line
  const pv = card.locator('.approval-preview-text')
  await expect(pv).toBeVisible()
  await expect(pv).toHaveText('hello')
  expect(await pv.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/mono|Menlo|Consolas/i)
  await expect(card.locator('.approval-one')).toContainText('ux.txt')
  expect(await card.evaluate((c) => document.activeElement === c), 'a card that just appeared is not auto-focused').toBe(false)
  expect(m.w).toBe(960); expect(m.r).toBe('12px'); expect(m.bar[0]).toBe('3px 100%')
  expect(m.bar[1]).not.toBe('rgba(0, 0, 0, 0)')
  expect(m.apH).toBe(32); expect(m.kbd).toBe('none')
  expect(m.eyebrow).toBe(false); expect(m.tech).toBe(0); expect(m.details).toBeLessThanOrEqual(1)
  expect(m.oneLine?.[0]).toBe('nowrap'); expect(m.oneLine?.[1]).toBeLessThanOrEqual(20.5) // one 20px line; layout reports 20.00001 (sub-pixel)
  // Approve is the ink colour, not the Bot colour
  expect(m.apBg).toBe(await page.evaluate(() => { const d = document.createElement('i'); d.style.color = 'var(--text)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }))
  await shoot(page, e, 'needs-you', theme) // at rest: no focus ring, no key hints
  await card.focus()
  await expect(card.locator('.approval-actions .kbd').first()).toBeVisible() // hints appear with focus

  // approve: the write fails (no box in the test server): the run ends without a "Didn't finish" card
  await card.getByRole('button', { name: /^Approve/ }).click()
  await expect(page.locator('.approval:not(.resolved)')).toHaveCount(0, { timeout: 30_000 })
  await page.waitForTimeout(2000) // a card, if any, lands at turn end
  await expect(page.locator('.wg-card[aria-label="Handoff"]')).toHaveCount(0)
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
  await openBot(page, 'Tabby') // leave the Main chat selected: the app remembers the open Bot, and a deleted one would 404 in the next spec
  await call(e, 'DELETE', `/api/agents/${bot.id}`)
})


const send = (sessionId: string, agentId: string, entries: unknown[]) => entries.map((e, i) => ({ seq: i + 1, updatedSeq: i + 1, entryId: `ap${i}`, agentId, sessionId, createdAt: Date.now() + i, body: e }))

test('send and long-content approvals: recipients on the line, 4 lines of body inline, fade and Show all', async ({ page, env, theme }) => {
  const e = env as unknown as { url: string; token: string; throwaway: string; fakeScript: string; app: any }
  const agents = await (await fetch(`${e.url}/api/agents`, { headers: { authorization: `Bearer ${e.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === e.throwaway)!.currentSessionId
  const BODY = ['Hi Dana,', 'The Meridian Freight wire is still unmatched.', 'Could you confirm the amount with the vendor', 'before Friday close?', 'Thanks,', 'Nate', 'P.S. numbers attached'].join('\n')
  const entries = send(sessionId, e.throwaway, [
    { kind: 'approval', approvalId: 'ap-send', toolUseId: 'tu1', surface: 'google', title: 'Send email to dana@meridian.example?', summary: 'Send an email', status: 'pending', expiresAt: Date.now() + 3_600_000, presentation: { title: 'Send email to dana@meridian.example?', fields: [{ label: 'To', value: 'dana@meridian.example' }, { label: 'Subject', value: 'Wire check' }, { label: 'Body', value: BODY }] } },
    { kind: 'approval', approvalId: 'ap-open', toolUseId: 'tu2', surface: 'browser', title: 'Open a site?', summary: 'Open example.com', status: 'pending', expiresAt: Date.now() + 3_600_000, presentation: { title: 'Open a site?', items: [{ icon: 'globe', primary: 'example.com' }] } },
  ])
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: e.throwaway, entries })
  await page.reload(); await page.locator('.rail').waitFor()
  await setMainSize(e.app, page, 1440, 900)
  await page.locator(`.rail-bot[data-id="${e.throwaway}"]`).click()
  const mail = page.locator('.approval:not(.resolved)').first()
  await expect(mail).toBeVisible({ timeout: 20_000 })
  await expect(mail.locator('.approval-one')).toContainText('dana@meridian.example') // recipients on the summary line
  const pv = mail.locator('.approval-preview-text:not(.approval-tail)')
  await expect(pv).toContainText('Meridian Freight wire')
  expect(await pv.evaluate((el) => [el.classList.contains('clamp'), Math.round(el.getBoundingClientRect().height), getComputedStyle(el).maskImage !== 'none'])).toEqual([true, 96, true]) // 4 lines + padding, faded
  await shoot(page, e, 'send', theme)
  await mail.getByRole('button', { name: 'Show all' }).click()
  await expect(pv).toContainText('P.S. numbers attached')
  expect(await pv.evaluate((el) => el.classList.contains('clamp'))).toBe(false)
  // an approval with no content stays one line: no preview block
  const open = page.locator('.approval:not(.resolved)').nth(1)
  await expect(open.locator('.approval-preview')).toHaveCount(0)
  await shoot(page, e, 'send-expanded', theme)
})
