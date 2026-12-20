import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { boxOf, expect, test, SHOWN_CHAT } from '../fixtures'

type Env = { url: string; token: string; fakeScript: string; app: import('@playwright/test').ElectronApplication }
const call = (env: Env, method: string, path: string, body?: unknown) =>
  fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  })
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const send = async (page: Page, text: string) => { await composer(page).fill(text); await composer(page).press('Enter') }
const openBot = async (page: Page, name: string) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeVisible()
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

test.describe('late growth of a reply parks it even when the chat has history', () => {
  let restore: (() => void) | undefined
  test.beforeEach(async ({ env }) => {
    const before = readFileSync(env.fakeScript, 'utf8')
    writeFileSync(env.fakeScript, JSON.stringify({ 'park-code': entry('park-code', 'PARKCODE intro.\n\n```python\nprint("x")\nprint("y")\n```'), 'park-table': entry('park-table', 'PARKTABLE intro.\n\n| name | note |\n|---|---|\n| first | ' + 'a long cell that wraps '.repeat(30) + ' |\n| second | short |'), 'park-short': entry('park-short', 'Two lines.\n\nDone here.'), ...JSON.parse(before) }, null, 2))
    restore = () => writeFileSync(env.fakeScript, before)
    await resize(env, 1280, 840)
  })
  test.afterEach(async ({ env }) => { restore?.(); await resize(env, 1600, 1000) })

  test('a short reply that grows past the room while rows above settle parks under the title (history in its own Bot)', async ({ page, env }) => {
    await call(env, 'POST', '/api/agents', { name: 'Park history Bot' })
    await openBot(page, 'Park history Bot')
    for (const [p, t] of [['park-code', 'PARKCODE'], ['park-table', 'PARKTABLE']]) { await send(page, p!); await reply(page, t!) } // history above the reply under test
    await send(page, 'park-short'); await reply(page, 'Two lines.')
    await settle(page, (v) => v.slack < 80, 'landed at the bottom')
    // m4:g after m1 logged `SC st=270.5 sh=2228` before the observer's `RO`: with history above, a layout-driven scroll event (rows re-measuring; scrollTop 188.5 -> 270.5) reaches onScroll with the grown height before the resize observer runs, so the reply reads as scrolled away from the bottom. Browser ordering is not reproducible on demand, so deliver that event synchronously after the growth.
    await page.evaluate((h) => {
      const sc = document.querySelector<HTMLElement>('.cs-chat .chat:not([hidden] *) .transcript')!, md = [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant .md')].at(-1)!
      const d = document.createElement('div'); d.style.height = `${h}px`; md.appendChild(d)
      void sc.scrollHeight // layout with the new height
      sc.dispatchEvent(new Event('scroll'))
    }, 1200)
    await settle(page, (v) => atTop(v) && v.jump, 'row top under the title after growth')
    await page.waitForTimeout(800)
    const v = await view(page)
    expect(atTop(v) && v.slack > 500, `parked, not dragged: ${JSON.stringify(v)}`).toBe(true)
  })
})
