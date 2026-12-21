import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// The owner's message shows the moment it is sent: before the server has it (the request is held in the page here), muted and
// marked Queued while the Bot is busy, then replaced in place by the server's copy (no duplicate) and normal once the Bot takes it up.
// A send that fails stays as a "Not sent" bubble with Retry.
const BOT = 'Sendy'

/** Hold or fail /api/sendPrompt by message text, in the page, and timestamp Enter, the bubble and the server's answer. */
const instrument = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __hold: Map<string, () => void>; __fail: Set<string>; __t: Record<string, number> }
  w.__hold = new Map(); w.__fail = new Set(); w.__t = {}
  const of = window.fetch
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input instanceof Request ? input.url : input).includes('/api/sendPrompt')) return of(input, init)
    const text = JSON.parse(String(init?.body ?? '{}')).text as string
    if (w.__fail.has(text)) throw new TypeError('Failed to fetch')
    const held = [...w.__hold.keys()].find((k) => text.includes(k))
    if (held) await new Promise<void>((r) => w.__hold.set(held, r))
    const res = await of(input, init)
    w.__t[`ack:${text}`] = performance.now()
    return res
  }
  new MutationObserver(() => {
    for (const b of document.querySelectorAll('.cs-chat .chat:not([hidden] *) .bubble.user')) for (const k of Object.keys(w.__t).filter((x) => x.startsWith('key:')).map((x) => x.slice(4))) if (b.textContent?.includes(k)) w.__t[`dom:${k}`] ??= performance.now()
  }).observe(document.body, { subtree: true, childList: true, characterData: true })
})
const hold = (page: Page, text: string) => page.evaluate((t) => { (window as unknown as { __hold: Map<string, () => void> }).__hold.set(t, () => {}) }, text)
const release = (page: Page, text: string) => page.evaluate((t) => { (window as unknown as { __hold: Map<string, () => void> }).__hold.get(t)?.() }, text)
const failOn = (page: Page, text: string, on: boolean) => page.evaluate(([t, o]) => { const f = (window as unknown as { __fail: Set<string> }).__fail; if (o) f.add(t as string); else f.delete(t as string) }, [text, on] as const)
const times = (page: Page) => page.evaluate(() => (window as unknown as { __t: Record<string, number> }).__t)

test('owner messages render on send: before the server ack, queued (gray) mid-turn, reconciled without duplicates, failed with Retry', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const s = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  s['opt-hold'] = { match: 'start the long job', tool: 'x', input: {}, reply: 'long job finished', holdMs: 6000 }
  writeFileSync(env.fakeScript, JSON.stringify(s, null, 2))
  const agent = await call('POST', '/api/agents', { name: BOT })
  const stored = async (text: string) => ((await call('GET', `/api/agents/${agent.id}/transcript?limit=50`)).entries as { body: { kind: string; text?: string } }[]).filter((e) => e.body.kind === 'user_message' && e.body.text === text).length
  const idle = () => expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === agent.id).status, { timeout: 30_000 }).toBe('idle')
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(BOT)
  await page.keyboard.press('Enter')
  const box = page.locator(`.composer textarea[placeholder^="Message ${BOT}"]`)
  await expect(box).toBeVisible()
  await instrument(page)
  const bubble = (text: string) => page.locator(`${SHOWN_CHAT} .bubble.user`, { hasText: text })
  const send = async (text: string) => { await page.evaluate((k) => { (window as unknown as { __t: Record<string, number> }).__t[`key:${k}`] = performance.now() }, text); await box.fill(text); await box.press('Enter') }

  // 1. Idle Bot, request held in the page: the bubble is there although the server has not even received it.
  await hold(page, 'hello while idle')
  await send('hello while idle')
  await expect(bubble('hello while idle')).toBeVisible({ timeout: 1000 })
  expect(await stored('hello while idle')).toBe(0)
  await expect(bubble('hello while idle')).not.toHaveClass(/queued/) // the Bot was free: a normal bubble
  await release(page, 'hello while idle')
  await expect.poll(() => stored('hello while idle')).toBe(1)
  await idle()
  await expect(bubble('hello while idle')).toHaveCount(1) // the server's copy replaced it: no duplicate

  // 2. Mid-turn: shows at once, gray and marked Queued, before the server has it; stays waiting until the Bot reads it, then normal.
  await send('start the long job')
  await expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === agent.id).status, { timeout: 10_000 }).not.toBe('idle')
  await hold(page, 'also check the totals')
  await send('also check the totals')
  const q = bubble('also check the totals')
  await expect(q).toBeVisible({ timeout: 1000 })
  await expect(q).toHaveClass(/queued/)
  await expect(q).toHaveCSS('filter', /grayscale/)
  await expect(page.locator('.send-waiting .send-state-label', { hasText: 'Queued' })).toBeVisible()
  expect(await stored('also check the totals')).toBe(0)
  await release(page, 'also check the totals')
  await expect.poll(() => stored('also check the totals')).toBe(1)
  await expect(q).toHaveClass(/queued/) // the server's copy still waits for the running turn
  await expect(q).not.toHaveClass(/queued/, { timeout: 30_000 }) // taken up: a normal bubble
  await idle()
  await expect(q).toHaveCount(1)
  const order = await page.locator(`${SHOWN_CHAT} .bubble.user`).allTextContents()
  expect(order.findIndex((t) => t.includes('start the long job'))).toBeLessThan(order.findIndex((t) => t.includes('also check the totals')))

  // 3. A send that fails stays as "Not sent" with Retry; Retry delivers it once.
  await failOn(page, 'this one fails first', true)
  await send('this one fails first')
  await expect(bubble('this one fails first')).toBeVisible({ timeout: 1000 })
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`)).toContainText('Not sent')
  await expect(bubble('this one fails first')).toHaveClass(/failed/)
  expect(await stored('this one fails first')).toBe(0)
  await failOn(page, 'this one fails first', false)
  await page.locator(`${SHOWN_CHAT} .send-failed`).getByRole('button', { name: 'Retry' }).click()
  await expect.poll(() => stored('this one fails first')).toBe(1)
  await expect(page.locator(`${SHOWN_CHAT} .send-failed`)).toHaveCount(0)
  await expect(bubble('this one fails first')).toHaveCount(1)

  const t = await times(page)
  const ms = (k: string, what: 'dom' | 'ack') => Math.round(t[`${what}:${k}`]! - t[`key:${k}`]!)
  console.log('SEND-LATENCY', JSON.stringify(['hello while idle', 'also check the totals'].map((k) => ({ k, bubbleMs: ms(k, 'dom'), ackMs: ms(k, 'ack') }))))
  await idle()
  await call('DELETE', `/api/agents/${agent.id}`)
})
