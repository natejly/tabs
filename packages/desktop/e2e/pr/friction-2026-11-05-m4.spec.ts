import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { boxOf, expect, test, openBotChat, SHOWN_CHAT } from '../fixtures'

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await openBotChat(page, name) // waits for this Bot's own composer (a Main chat is open already, #828)
}
const resize = (env: Env, w: number, h: number) => env.app.evaluate(({ BrowserWindow }, [cw, ch]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(cw!, ch!) }, [w, h])

const LONG = Array.from({ length: 14 }, (_, i) => `## ${i === 0 ? 'M4 first heading' : `Section ${i + 1}`}\n\nParagraph for section ${i + 1}. It says a few things so the row is a believable height for a long answer.`).join('\n\n')
const MERMAID = `${LONG}\n\n\`\`\`mermaid\ngraph TD\n  A[Start] --> B[Middle]\n  B --> C[End]\n  C --> D[Done]\n\`\`\``
const lines = (n: number) => Array.from({ length: n }, (_, i) => `Edge line ${i + 1}`).join('\n\n')
const entry = (match: string, reply: string, holdMs?: number) => ({ match, tool: '', input: {}, reply, ...(holdMs ? { holdMs } : {}) })

/** Pixels, measured live: the newest reply's row (the transcript-col child, which the entrance animation never transforms), the title, the scroller. */
const view = (page: Page) => page.evaluate(() => {
  const sc = document.querySelector<HTMLElement>('.cs-chat .chat:not([hidden] *) .transcript')!
  const row = [...document.querySelectorAll<HTMLElement>('.cs-chat .chat:not([hidden] *) .assistant')].at(-1)!.closest<HTMLElement>('.transcript-col > *')!
  const cs = getComputedStyle(sc)
  return {
    rowTop: row.getBoundingClientRect().top, rowH: row.offsetHeight, idBottom: document.querySelector('[data-testid="chat-identity"]')!.getBoundingClientRect().bottom,
    trTop: sc.getBoundingClientRect().top, st: sc.scrollTop, slack: sc.scrollHeight - sc.scrollTop - sc.clientHeight,
    room: sc.clientHeight - parseFloat(cs.scrollPaddingTop) - parseFloat(cs.scrollPaddingBottom), jump: !!document.querySelector('.chat-jump'),
  }
})
/** The row's top sits just under the title (not above it, not far below). */
const atTop = (v: Awaited<ReturnType<typeof view>>) => v.rowTop >= v.idBottom - 1 && v.rowTop <= v.idBottom + 30
const settle = (page: Page, pred: (v: Awaited<ReturnType<typeof view>>) => boolean, msg: string) => expect.poll(async () => pred(await view(page)), { message: msg, timeout: 8000 }).toBe(true)
const grow = (page: Page, px: number) => page.evaluate((h) => { const md = [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant .md')].at(-1)!; const d = document.createElement('div'); d.style.height = `${h}px`; md.appendChild(d) }, px)
const reply = (page: Page, text: string) => expect(page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: text }).last()).toBeVisible({ timeout: 20_000 })

test.describe('a reply taller than the room opens at its first line', () => {
  let restore: (() => void) | undefined
  test.beforeEach(async ({ env, page }) => { // `page` first: its fixture resets the window to the project size, which would undo the resize below
    void page
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({
      'm4-long': entry('m4-long', LONG), 'm4-short': entry('m4-short', 'Two lines.\n\nDone here.'), 'm4-held': entry('m4-held', LONG, 3000),
      'm4-mermaid': entry('m4-mermaid', MERMAID), 'm4-cal5': entry('m4-cal5', lines(5)), 'm4-cal10': entry('m4-cal10', lines(10)),
      'm4-write': { match: 'm4-write', tool: 'box_write_file', input: { path: 'm4.txt', content: 'hello' } },
      ...JSON.parse(before),
    }, null, 2))
    restore = () => writeFileSync(env.fakeScript, before)
    await resize(env, 1280, 840)
  })
  test.afterEach(async ({ env }) => { restore?.(); await call(env, 'POST', '/api/approvals/deny-all').catch(() => {}); await resize(env, 1600, 1000) })

  const land = async (page: Page, bot: string, prompt = 'm4-long', text = 'M4 first heading') => { await openBot(page, bot); await send(page, prompt); await reply(page, text) }

  test('a: a long reply lands with its top under the header, the jump button shows, and nothing drags it later', async ({ page }) => {
    await land(page, 'Bot 13')
    await settle(page, (v) => atTop(v) && v.jump, 'row top under the title with the jump button')
    const v = await view(page)
    expect(v.rowH, 'the reply must be taller than the room').toBeGreaterThan(v.room)
    const h = await boxOf(page.locator(`${SHOWN_CHAT} .assistant h2`, { hasText: 'M4 first heading' }))
    const tr = await boxOf(page.locator(`${SHOWN_CHAT} .transcript`)), comp = await boxOf(page.locator(`${SHOWN_CHAT} .composer`))
    expect(h.y).toBeGreaterThanOrEqual(tr.y); expect(h.y + h.height).toBeLessThanOrEqual(comp.y)
    await page.waitForTimeout(1200)
    const w = await view(page)
    expect(atTop(w) && w.jump && w.st === v.st, `still parked after 1.2s: ${JSON.stringify([v.st, w.st])}`).toBe(true)
  })

  test('b: a two-line reply ends at the bottom', async ({ page }) => {
    await land(page, 'Bot 14', 'm4-short', 'Two lines.')
    await settle(page, (v) => v.slack < 80 && !v.jump, 'at the bottom')
  })

  test('c: a reply that arrives while the reader is scrolled up does not move the view', async ({ page }) => {
    await land(page, 'Bot 15') // content to scroll in
    await send(page, 'm4-held')
    await expect(page.locator(`${SHOWN_CHAT} :is(.typing-row, .status-row, .shimmer)`).first()).toBeVisible({ timeout: 10_000 }).catch(() => {})
    await page.locator(`${SHOWN_CHAT} .transcript`).evaluate((el) => { el.scrollTop = 0 })
    await expect(page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: 'M4 first heading' })).toHaveCount(2, { timeout: 20_000 })
    await page.waitForTimeout(1000)
    expect(await page.locator(`${SHOWN_CHAT} .transcript`).evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('d: a waiting approval card is still revealed, Approve in view', async ({ page, env }) => {
    const s = await call(env, 'GET', '/api/settings')
    const saved = { approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride }
    await call(env, 'PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    try {
      await land(page, 'Bot 16')
      await send(page, 'm4-write')
      const card = page.locator(`${SHOWN_CHAT} .approval.pending`)
      await expect(card).toBeVisible({ timeout: 20_000 })
      await expect.poll(async () => {
        const a = await boxOf(card.getByRole('button', { name: /^Approve/ })), tr = await boxOf(page.locator(`${SHOWN_CHAT} .transcript`)), comp = await boxOf(page.locator(`${SHOWN_CHAT} .composer`))
        return a.y >= tr.y - 1 && a.y + a.height <= comp.y + 1
      }, { timeout: 8000 }).toBe(true)
    } finally { await call(env, 'PUT', '/api/settings', { ...(await call(env, 'GET', '/api/settings')), ...saved }) }
  })

  test('e: sending a new message after a parked reply returns to the bottom', async ({ page }) => {
    await land(page, 'Bot 17')
    await settle(page, (v) => atTop(v) && v.jump, 'parked')
    await send(page, 'm4-short')
    await reply(page, 'Two lines.')
    await settle(page, (v) => v.slack < 80 && !v.jump, 'back at the bottom')
  })

  test('f: growth after landing (a real mermaid diagram, then an injected block) leaves the view alone', async ({ page }) => {
    await land(page, 'Bot 18', 'm4-mermaid')
    await settle(page, (v) => atTop(v) && v.jump, 'parked')
    const v = await view(page)
    // The diagram renders after the reply lands: real growth of the parked row.
    await expect(page.locator(`${SHOWN_CHAT} .assistant svg`).first()).toBeAttached({ timeout: 15_000 })
    await page.waitForTimeout(800)
    const w = await view(page)
    console.log(`mermaid: row ${v.rowH} -> ${w.rowH}`)
    expect(w.rowH).toBeGreaterThanOrEqual(v.rowH) // it can already be drawn when we first measure (small window: 1043 -> 1355 was seen)
    expect(w.st).toBe(v.st)
    await grow(page, 500)
    await page.waitForTimeout(800)
    expect((await view(page)).st).toBe(v.st)
  })

  test('g: a short reply that grows past the room after landing goes under the header, not to the end', async ({ page }) => {
    await land(page, 'Bot 19', 'm4-short', 'Two lines.')
    await settle(page, (v) => v.slack < 80, 'landed at the bottom')
    await grow(page, 1200) // injected height: an image or diagram arriving late
    await settle(page, (v) => atTop(v) && v.jump, 'row top under the title after growth')
    await page.waitForTimeout(800)
    const v = await view(page)
    expect(atTop(v) && v.slack > 500, `parked, not dragged: ${JSON.stringify(v)}`).toBe(true)
  })

  test('h: a row-sized element appended after landing does not move a parked reply', async ({ page }) => {
    await land(page, 'Bot 20')
    await settle(page, (v) => atTop(v), 'parked')
    const st = (await view(page)).st
    await page.locator(`${SHOWN_CHAT} .transcript-col`).evaluate((c) => { const d = document.createElement('div'); d.style.height = '48px'; c.appendChild(d) })
    await page.waitForTimeout(800)
    expect((await view(page)).st).toBe(st)
  })

  test('i: Jump to latest goes to the end and growth then follows the bottom', async ({ page }) => {
    await land(page, 'Bot 21')
    await settle(page, (v) => atTop(v) && v.jump, 'parked')
    await page.getByRole('button', { name: 'Jump to latest' }).click()
    await settle(page, (v) => v.slack < 2 && !v.jump, 'at the end')
    await grow(page, 300)
    await settle(page, (v) => v.slack < 2, 'follows later growth')
  })

  test('j: a reply only a little taller than the room stays parked (nearBottom reads true there)', async ({ page, env }) => {
    // Calibrate: height of n one-line paragraphs, from 5 and 10.
    await openBot(page, 'Bot 23')
    const heights: number[] = []
    for (const [p, t] of [['m4-cal5', 'Edge line 5'], ['m4-cal10', 'Edge line 10']] as const) { await send(page, p); await reply(page, t); heights.push((await view(page)).rowH) }
    const per = (heights[1]! - heights[0]!) / 5, base = heights[0]! - 5 * per
    const room = (await view(page)).room
    const n = Math.round((room + 40 - base) / per)
    writeFileSync(env.fakeScript, JSON.stringify({ ...JSON.parse(readFileSync(env.fakeScript, 'utf8')), 'm4-edge': entry('m4-edge', lines(n)) }, null, 2))
    await openBot(page, 'Bot 22'); await send(page, 'm4-edge'); await reply(page, `Edge line ${n}`)
    await settle(page, (v) => atTop(v), 'parked')
    const v = await view(page)
    const over = v.rowH - v.room
    console.log(`edge: ${n} lines, row ${v.rowH}, room ${v.room}, overflow ${over}, slack at park ${v.slack}`)
    expect(over, 'overflow in the 20-60px band').toBeGreaterThanOrEqual(20); expect(over).toBeLessThanOrEqual(60)
    expect(v.slack, 'nearBottom would read true here: the guard is what holds it').toBeLessThan(80)
    await page.waitForTimeout(1200)
    const w = await view(page)
    expect(atTop(w) && w.jump && w.st === v.st, `still parked: ${JSON.stringify([v.st, w.st])}`).toBe(true)
  })

  test('k: reopening a chat keeps today (bottom); leaving a parked chat restores its parked position', async ({ page }) => {
    await openBot(page, 'Bot 24')
    await send(page, 'm4-held') // 3s hold: the reply lands while another chat is open
    await openBot(page, 'Bot 12')
    await page.waitForTimeout(4500)
    await openBot(page, 'Bot 24')
    await reply(page, 'M4 first heading')
    await settle(page, (v) => v.slack < 80 && !v.jump, 'reply that landed in the background opens at the bottom, as today')
    // Parked chat, away and back.
    await send(page, 'm4-long')
    await expect(page.locator(`${SHOWN_CHAT} .assistant .md`, { hasText: 'M4 first heading' })).toHaveCount(2, { timeout: 20_000 })
    await settle(page, (v) => atTop(v) && v.jump, 'parked')
    const st = (await view(page)).st
    await openBot(page, 'Bot 12'); await openBot(page, 'Bot 24')
    await page.waitForTimeout(800)
    const w = await view(page)
    // Saved-scroll restore is only approximate in this app (a hand-scrolled 1200 also comes back near 1800 while older rows are still prepending): assert it is restored, not sent to the bottom.
    expect(w.jump && w.slack > 300, `restored off the bottom, not re-followed: saved ${st}, now ${w.st}, slack ${w.slack}`).toBe(true)
  })

  test('l: a reply that fit stays at the bottom when the window shrinks in height only', async ({ page, env }) => {
    await land(page, 'Bot 11', 'm4-cal10', 'Edge line 10') // ten lines: fits at 840, taller than the room at 460
    await settle(page, (v) => v.slack < 80 && !v.jump, 'at the bottom')
    const before = await view(page)
    await resize(env, 1280, 460) // only the scroller resizes, not the column
    await expect.poll(async () => (await view(page)).room).toBeLessThan(before.rowH)
    await page.waitForTimeout(1000)
    const v = await view(page)
    expect(v.slack < 80 && !v.jump, `still following the bottom, not parked: ${JSON.stringify(v)}`).toBe(true)
  })
})
