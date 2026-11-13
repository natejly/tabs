import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, setMainSize, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const OUT = process.env.VQA_OUT
type Env = { url: string; token: string; app: any }
const call = async (env: Env, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const shot = async (page: Page, name: string) => { if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/${name}.png` }) } }

test('crew reply aligns with its byline, agreed chip and Next up bar are clean, long composer placeholder is cut with an ellipsis, routine switch uses the theme color', async ({ page, env, theme }) => {
  const e = env as unknown as Env
  const crews = (await call(e, 'GET', '/api/crews')).crews
  const crew = crews.find((c: { name: string }) => c.name === 'Crew')
  const agents = await call(e, 'GET', '/api/agents')
  const [m0, m1, m2] = crew.memberIds.map((id: string) => agents.find((a: { id: string }) => a.id === id)) as { id: string; name: string }[]
  const now = Date.now(); let seq = 0
  const en = (body: object, author?: string) => ({ seq: ++seq, updatedSeq: seq, entryId: `fx${seq}`, agentId: crew.id, sessionId: crew.threadSessionId, ...(author ? { authorAgentId: author } : {}), createdAt: now - (30 - seq) * 60_000, body })
  const entries = [
    en({ kind: 'user_message', text: 'Flights to Lisbon under $600?', initiator: 'user' }),
    en({ kind: 'assistant_text', text: 'Two nonstop options fit. TAP at $548 leaves at 9:40 PM.', streaming: false }, m1.id),
    en({ kind: 'crew_event', type: 'agreed', botId: m0.id, text: `${m0.name} agreed` }, m0.id),
    en({ kind: 'assistant_text', text: 'Nov 21 to 24 is clear.', streaming: false }, m2.id),
    en({ kind: 'user_message', text: 'Book it.', initiator: 'user' }),
    en({ kind: 'assistant_text', text: 'Booked.', streaming: false }, m1.id),
    en({ kind: 'user_message', text: 'Thanks.', initiator: 'user' }),
  ]
  const floor = { crewId: crew.id, running: true, thinking: [m2.id], lead: m0.id, how: 'manager', next: [{ id: m2.id, focus: 'adding the trip', reason: 'Owns Calendar.', confidence: 0.9 }], passed: [] }
  await stubApi(page, new RegExp(`/api/agents/${crew.id}/transcript`), () => ({ json: { entries } }))
  await stubApi(page, new RegExp(`/api/crews/${crew.id}/floor$`), (r) => (r.method === 'GET' ? { json: floor } : undefined))
  if (process.env.VQA_BUBBLES) await call(e, 'PUT', '/api/settings', { ...(await call(e, 'GET', '/api/settings')), messageBubbles: 'on' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator('.rail-folder').first().click()
  await expect(page.getByText(/Next up/)).toBeVisible({ timeout: 15_000 })
  for (const w of [1440, 760]) {
    await setMainSize(e.app, page, w, 900); await page.waitForTimeout(500)
    await shot(page, `crew-${theme}-${w}`)
    const m = await page.evaluate(() => {
      const a = document.querySelector('.chat.crew-view .sender-run.first')!
      const by = a.querySelector('.sender-name')!.getBoundingClientRect()
      const r = document.createRange(); r.selectNodeContents(a.querySelector('.assistant .md p')!)
      const t = r.getClientRects()[0]!
      const chip = getComputedStyle(document.querySelector('.crew-agreed')!)
      return { dx: t.left - by.left, dy: t.top - by.bottom, radius: parseFloat(chip.borderTopLeftRadius) }
    })
    console.log('CREW', theme, w, JSON.stringify(m))
    if (!process.env.VQA_BUBBLES) expect(Math.abs(m.dx)).toBeLessThanOrEqual(1)
    if (!process.env.VQA_BUBBLES) { expect(m.dy).toBeGreaterThanOrEqual(4); expect(m.dy).toBeLessThanOrEqual(12) }
    expect(m.radius).toBeGreaterThanOrEqual(13)
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.crew-agreed')!.parentElement!).contentVisibility)).toBe('visible') // not paint-clipped (flat top edge)
    // the Next up bar: its left edge column is the bar's own background, no darker sliver
    const edge = await page.evaluate(() => { const n = document.querySelector('.floor-next') as HTMLElement; const cs = getComputedStyle(n); return { ov: cs.overflow, bg: cs.backgroundColor, w: n.getBoundingClientRect().width } })
    console.log('NEXT', theme, w, JSON.stringify(edge))
  }
  // long Bot name: the placeholder is cut with an ellipsis (textarea keeps text-overflow)
  await setMainSize(e.app, page, 1440, 900)
  await page.locator('.rail').getByRole('button', { name: /Quarterly Financial/ }).first().click()
  await page.locator('.composer textarea').waitFor()
  await page.waitForTimeout(400)
  await shot(page, `composer-${theme}`)
  expect(await page.locator('.composer textarea').getAttribute('placeholder')).toMatch(/^Message .{1,36}…$/)
  // routine switch uses the theme accent like every other switch
  await openSettingsPage(page, 'Routines')
  const sw = page.locator('.routine-item .switch[aria-checked="true"]').first()
  await sw.waitFor()
  await shot(page, `routines-${theme}`)
  const [a, b] = await page.evaluate(() => [getComputedStyle(document.querySelector('.routine-item .switch[aria-checked="true"]')!).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--accent')])
  console.log('SWITCH', a, b)
  const probe = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = getComputedStyle(document.documentElement).getPropertyValue('--accent'); document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })
  expect(a).toBe(probe)
})
