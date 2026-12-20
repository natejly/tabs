import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { bubblesOn } from '../bubbles'
import { boxOf, expect, inside, test, viewport, openBotChat, shownChat, SHOWN_CHAT } from '../fixtures'

let undo: (() => Promise<void>) | undefined
test.afterEach(async () => { await undo?.(); undo = undefined }) // bubbles back to the seeded setting for the next spec

const RICH = String.raw`# Big heading

Intro with a [link](https://example.com) and inline $x^2$ maths.

- first
  - nested one
  - nested two
- second

Checklist:

- [x] done task
- [ ] open task
- plain item in a task list

| name | qty |
|:----:|----:|
| a | 1 |
| b | 2 |

~~~js
const answer = 42
~~~

It costs $5 and $10 per seat.

$$E=mc^2$$

so \( x \) holds and

\[ y^2 \]

Closing paragraph.`

async function openBot(page: Page, name: string) {
  await openBotChat(page, name) // waits for this Bot's own composer (a Main chat is open already, #828)
}

test('rich markdown reply fills the column, renders maths, code and GFM; short replies stay chips', async ({ page, env }, testInfo) => {
  undo = await bubblesOn(env, page) // measures the bubble: it fills the column (prose has an avatar gutter)
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['md-rich'] = { match: 'md-rich-sample', tool: 'none', input: {}, reply: RICH.replace(/^~~~js/m, '```js').replace(/^~~~$/m, '```') }
  script['md-short'] = { match: 'md-short-sample', tool: 'none', input: {}, reply: 'Sure thing.' }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await openBot(page, 'Bot 06')
    const box = shownChat(page).box
    await box.fill('md-rich-sample')
    await box.press('Enter')
    const rich = page.locator(`${SHOWN_CHAT} .assistant`).filter({ has: page.locator('.md h1') }).first()
    await expect(rich.locator('.katex-display').first()).toBeVisible({ timeout: 30_000 })
    await expect(rich.locator('.hljs-keyword').first()).toBeVisible()
    // math/highlight are lazy and streaming settles last: wait for the final paragraph
    await expect(rich).toContainText('Closing paragraph.')
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })

    const g = await page.evaluate(() => {
      const r = (e: Element | null) => { const b = e!.getBoundingClientRect(); return { l: b.left, r: b.right, c: (b.left + b.right) / 2, w: b.width } }
      const as = document.querySelectorAll('.cs-chat .chat:not([hidden] *) .assistant')
      const a = [...as].find((e) => e.querySelector('.md h1'))!
      const md = a.querySelector('.md')!
      const cs = (e: Element | null) => getComputedStyle(e!)
      const disp = a.querySelector('.katex-display')!
      const p = a.querySelector('.md > p')!
      const text = (md.textContent ?? '')
      const user = [...document.querySelectorAll('.cs-chat .chat:not([hidden] *) .bubble.user')].pop()
      return {
        col: r(document.querySelector('.cs-chat .chat:not([hidden] *) .transcript-col')), composer: r(document.querySelector('.cs-chat .chat:not([hidden] *) .composer')), asst: r(a), md: r(md),
        disp: r(disp), katex: r(disp.querySelector('.katex')), dispAlign: cs(disp).textAlign, pAlign: cs(p).textAlign,
        h1: parseFloat(cs(a.querySelector('.md h1')).fontSize), p: parseFloat(cs(p).fontSize),
        text, user: user ? r(user) : null, tableScroll: cs(a.querySelector('.md-table')).overflowX,
        cell: (a.querySelector('td') as HTMLElement).style.textAlign || cs(a.querySelector('td')).textAlign,
        checks: a.querySelectorAll('input[type=checkbox]').length, plainMarker: cs([...a.querySelectorAll('li')].find((l) => l.textContent?.includes('plain item'))!).listStyleType, nested: a.querySelectorAll('li li').length, count: a.querySelectorAll('.katex').length,
      }
    })
    expect(Math.abs(g.asst.l - g.col.l), `assistant left ${g.asst.l} vs col ${g.col.l}`).toBeLessThanOrEqual(2)
    expect(Math.abs(g.asst.r - g.col.r), `assistant right ${g.asst.r} vs col ${g.col.r}`).toBeLessThanOrEqual(2)
    expect(Math.abs(g.md.c - g.composer.c), `md centre ${g.md.c} vs composer ${g.composer.c}`).toBeLessThanOrEqual(2)
    expect(g.dispAlign).toBe('center')
    expect(Math.abs(g.katex.c - g.md.c), `katex centre ${g.katex.c} vs md ${g.md.c}`).toBeLessThanOrEqual(4)
    expect(g.pAlign).not.toBe('center')
    expect(g.text).not.toMatch(/\$\$|\\\[|\\\(/)
    expect(g.text).toContain('$5 and $10')
    expect(g.h1).toBeGreaterThan(g.p)
    expect(g.tableScroll).toBe('auto')
    expect(g.cell).toBe('center')
    expect(g.checks).toBe(2)
    expect(g.plainMarker, 'a plain item in a mixed task list keeps its bullet').not.toBe('none')
    expect(g.nested).toBeGreaterThan(0)
    expect(g.count, 'inline, three display formulas').toBeGreaterThanOrEqual(4)
    if (g.user) expect(g.user.w, 'user bubble is not widened').toBeLessThanOrEqual(g.col.w * 0.75 + 2)

    const dir = process.env.MD_SHOT_DIR
    if (dir) { mkdirSync(dir, { recursive: true }); await rich.screenshot({ path: join(dir, `md-rich-${testInfo.project.name}.png`) }) }

    await box.fill('md-short-sample')
    await box.press('Enter')
    const short = page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'Sure thing.' }).first()
    await expect(short).toBeVisible({ timeout: 30_000 })
    const s = await short.evaluate((e) => { const b = e.getBoundingClientRect(), c = document.querySelector('.cs-chat .chat:not([hidden] *) .transcript-col')!.getBoundingClientRect(); return { l: b.left, w: b.width, cl: c.left, cw: c.width } })
    expect(Math.abs(s.l - s.cl), 'short reply hugs the left').toBeLessThanOrEqual(2)
    expect(s.w, 'short reply is narrower than the column').toBeLessThan(s.cw * 0.5)
    if (dir) await page.screenshot({ path: join(dir, `md-page-${testInfo.project.name}.png`) })
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})

const LONG = Array.from({ length: 90 }, (_, i) => `word${i + 1}`).join(' ')
const WIDE = `| ${Array.from({ length: 14 }, (_, i) => `column number ${i + 1} header`).join(' | ')} |\n|${' --- |'.repeat(14)}\n| ${Array.from({ length: 14 }, (_, i) => `cell value ${i + 1} text`).join(' | ')} |`

test('long prose fills the column, streams without a caret for non-Dev users, and its reaction bar stays on screen', async ({ page, env }) => {
  undo = await bubblesOn(env, page)
  await openBot(page, 'Bot 11')
  await page.evaluate(() => {
    const w = window as unknown as { __md: { streaming: number; caret: number } }
    w.__md = { streaming: 0, caret: 0 }
    new MutationObserver(() => {
      w.__md.streaming += document.querySelectorAll('.md.streaming').length
      w.__md.caret += document.querySelectorAll('.md.caret').length
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  const box = shownChat(page).box
  await box.fill(`prose check ${LONG}`)
  await box.press('Enter')
  const a = page.locator(`${SHOWN_CHAT} .assistant`).filter({ hasText: 'word80' }).first()
  await expect(a).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
  const seen = await page.evaluate(() => (window as unknown as { __md: { streaming: number; caret: number } }).__md)
  test.info().annotations.push({ type: 'streaming-mutations', description: String(seen.streaming) }) // non-Dev replies may land whole, so streaming>0 is not asserted
  expect(seen.caret, 'the caret is Dev mode only').toBe(0)
  const col = await boxOf(page.locator(`${SHOWN_CHAT} .transcript-col`))
  const ab = await boxOf(a)
  expect(Math.abs(ab.x - col.x), `left ${ab.x} vs ${col.x}`).toBeLessThanOrEqual(2)
  expect(Math.abs(ab.x + ab.width - (col.x + col.width)), 'right edge').toBeLessThanOrEqual(2)
  await a.hover()
  const bar = a.locator('> .reaction-bar')
  await expect(bar).toHaveCSS('opacity', '1')
  const bb = await boxOf(bar)
  expect(inside(bb, await viewport(page), 0), `reaction bar ${JSON.stringify(bb)} inside the window`).toBe(true)
})

test('a genuinely wide table scrolls inside the reply instead of widening it', async ({ page, env }) => {
  const raw = readFileSync(env.fakeScript, 'utf8')
  const script = JSON.parse(raw) as Record<string, unknown>
  script['md-wide'] = { match: 'md-wide-sample', tool: 'none', input: {}, reply: `Wide:\n\n${WIDE}` }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  try {
    await openBot(page, 'Bot 05')
    const box = shownChat(page).box
    await box.fill('md-wide-sample')
    await box.press('Enter')
    const a = page.locator(`${SHOWN_CHAT} .assistant`).filter({ has: page.locator('.md-table') }).first()
    await expect(a).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.md.streaming')).toHaveCount(0, { timeout: 15_000 })
    const t = await a.locator('.md-table').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }))
    expect(t.sw, `scrollWidth ${t.sw} > clientWidth ${t.cw}`).toBeGreaterThan(t.cw)
    const col = await boxOf(page.locator(`${SHOWN_CHAT} .transcript-col`))
    const ab = await boxOf(a)
    expect(ab.x + ab.width, 'reply stays inside the column').toBeLessThanOrEqual(col.x + col.width + 2)
    expect(ab.x).toBeGreaterThanOrEqual(col.x - 2)
  } finally {
    writeFileSync(env.fakeScript, raw)
  }
})
