import { mkdirSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'

type Env = { url: string; token: string }
const call = (env: Env) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

const DOC = [
  '# A heading', '',
  'First paragraph with some words in it.', '',
  '- list item one', '- list item two', '',
  '```js', 'const answer = 42', '```', '',
  '| name | value |', '|---|---|', '| alpha | one |', '',
  '<div class="x">raw html block</div>', '',
  'Last paragraph after the raw block.', '',
].join('\n')

const SHOTS = process.env.SHOTS_DIR ?? '/tmp/claude-1001/md-caret'
const stage = process.env.SHOTS_STAGE ?? 'after'
const check = stage === 'before' ? expect.soft : expect // the before run records what is wrong instead of stopping at it

/** Click `sel` at character `at` of its first text node (or its start, `at` 0) and return the click point. */
async function clickText(page: Page, sel: string, at: number) {
  await page.evaluate((s) => document.querySelector(s)!.scrollIntoView({ block: 'center' }), sel)
  await page.waitForTimeout(250) // a floating bar (table controls) repositions after a scroll
  const pt = await page.evaluate(([s, n]) => {
    const el = document.querySelector(s as string) as HTMLElement
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const t = w.nextNode() as Text
    const r = document.createRange()
    r.setStart(t, n as number); r.setEnd(t, Math.min(t.length, (n as number) + 1))
    const b = r.getBoundingClientRect()
    return { x: (n as number) === 0 ? b.left + 1 : b.left, y: b.top + b.height / 2 }
  }, [sel, at] as const)
  await page.mouse.click(pt.x, pt.y)
  return pt
}

/**
 * Playwright hides the caret in screenshots unless asked (`caret: 'initial'`), and it blinks: grab a few frames and keep the biggest (the one with the caret drawn).
 */
async function shot(page: Page, theme: string, name: string, pt: { x: number; y: number }) {
  let best: Buffer | undefined
  for (let i = 0; i < 6; i++) {
    const png = await page.screenshot({ caret: 'initial', clip: { x: Math.max(0, pt.x - 60), y: Math.max(0, pt.y - 18), width: 180, height: 36 } })
    if (!best || png.length > best.length) best = png
    await page.waitForTimeout(110)
  }
  writeFileSync(`${SHOTS}/${stage}-${theme}-${name}.png`, best!)
}

test('edit in place: the caret is visible, the I-beam shows, and a raw block carries no label', async ({ page, env, theme }) => {
  mkdirSync(SHOTS, { recursive: true })
  const botId = ((await call(env)('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
  await call(env)('POST', '/api/files', { agentId: botId, name: 'caret.md', text: DOC })
  const pane = await openLibraryFile(page, 'Bot 01', 'caret.md')
  await pane.getByRole('radio', { name: 'Edit in place' }).click()
  const ed = pane.locator('.ip-pm')
  await expect(ed).toBeVisible()

  // Cursor shape over text.
  const cursorOf = (sel: string) => page.evaluate((s) => getComputedStyle(document.querySelector(s)!).cursor, sel)
  for (const sel of ['.ip-pm p', '.ip-pm h1', '.ip-pm li p']) check(await cursorOf(sel), `cursor over ${sel}`).toBe('text')

  // Click into the first paragraph: focus must land in the contenteditable and the selection inside it.
  const p = '.ip-pm > p'
  const pt = await clickText(page, p, 6)
  await expect(ed).toBeFocused()
  check(await page.evaluate(() => document.activeElement?.getAttribute('contenteditable'))).toBe('true')
  check(await page.evaluate(() => { const s = getSelection(); return !!s && s.rangeCount > 0 && !!document.querySelector('.ip-pm')?.contains(s.anchorNode) })).toBe(true)

  // caret-color: a real colour, not transparent, and not the page background, on the editor and the elements the caret sits in.
  const colors = await page.evaluate(() => {
    const bgOf = (el: Element) => { for (let e: Element | null = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
    return ['.ip-pm', '.ip-pm p', '.ip-pm h1', '.ip-pm li p', '.ip-pm pre code', '.ip-pm td p'].map((s) => {
      const el = document.querySelector(s)!
      return { s, caret: getComputedStyle(el).caretColor, color: getComputedStyle(el).color, bg: bgOf(el) }
    })
  })
  for (const c of colors) {
    check(c.caret, `${c.s} caret-color (${theme})`).not.toMatch(/transparent|rgba\(\d+, \d+, \d+, 0\)/)
    check(c.caret, `${c.s} caret differs from its background (${theme})`).not.toBe(c.bg)
    check(c.caret, `${c.s} caret is the text colour`).toBe(c.color)
  }
  const width = await page.evaluate(() => getComputedStyle(document.querySelector('.ip-pm')!).caretShape)
  check(['auto', 'bar']).toContain(width)

  // Zoomed captures of the caret in each place.
  await shot(page, theme, 'paragraph-mid-word', pt)
  await shot(page, theme, 'paragraph-start', await clickText(page, p, 0))
  await shot(page, theme, 'heading', await clickText(page, '.ip-pm h1', 4))
  await shot(page, theme, 'list-item', await clickText(page, '.ip-pm li p', 5))
  await shot(page, theme, 'code-block', await clickText(page, '.ip-pm pre code', 3))
  await shot(page, theme, 'table-cell', await clickText(page, '.ip-pm td p', 2))

  // Empty line: end of the last paragraph, Enter.
  const last = '.ip-pm > p:last-of-type'
  await clickText(page, last, 3)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(ed.locator('p.is-empty')).toHaveCount(1)
  const empty = await page.evaluate(() => { const b = document.querySelector('.ip-pm p.is-empty')!.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 } })
  await shot(page, theme, 'empty-line', empty)
  await page.keyboard.press('Backspace')

  // Raw block: no label, no "raw markdown" text anywhere, before or after opening it.
  const raw = pane.locator('.ip-raw')
  await expect(raw).toHaveCount(1)
  await raw.scrollIntoViewIfNeeded()
  await check(pane.getByText(/raw markdown/i)).toHaveCount(0)
  const rb = await raw.boundingBox()
  await page.screenshot({ caret: 'initial', path: `${SHOTS}/${stage}-${theme}-raw-block.png`, clip: { x: rb!.x - 20, y: rb!.y - 40, width: Math.min(420, rb!.width + 40), height: rb!.height + 80 } })
  await raw.click()
  await expect(raw.locator('textarea')).toBeFocused()
  await check(pane.getByText(/raw markdown|front matter/i)).toHaveCount(0)
  // The open source field keeps its caret even though the block is node-selected (prosemirror hides every caret under a node selection).
  const rawCaret = await page.evaluate(() => { const t = document.querySelector('.ip-raw-src')!; return { caret: getComputedStyle(t).caretColor, color: getComputedStyle(t).color, cursor: getComputedStyle(t).cursor } })
  check(rawCaret.caret).not.toMatch(/transparent|rgba\(\d+, \d+, \d+, 0\)/)
  check(rawCaret.caret).toBe(rawCaret.color)
  check(rawCaret.cursor).toBe('text')
  check(await page.evaluate(() => getComputedStyle(document.querySelector('.ip-raw-src')!).outlineStyle), 'no focus frame on the open source').toBe('none')
  const rb2 = await raw.boundingBox()
  await page.screenshot({ caret: 'initial', path: `${SHOTS}/${stage}-${theme}-raw-block-editing.png`, clip: { x: rb2!.x - 20, y: rb2!.y - 40, width: Math.min(420, rb2!.width + 40), height: rb2!.height + 80 } })
  await page.keyboard.press('Escape')
  // Caret next to the raw block: the paragraph after it.
  await shot(page, theme, 'next-to-raw-block', await clickText(page, last, 3))
  await page.screenshot({ path: `${SHOTS}/${stage}-${theme}-overview.png` })
})
