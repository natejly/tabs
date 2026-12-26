import fs from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab, openStagePanel, showChat } from '../stage'

// One hover and press system (docs/motion.md): the same fill strength, instant in and soft out, rows that light up, glyphs that answer, press on icon buttons.
const css = (l: Locator, prop: string) => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop)
const away = (page: Page) => page.mouse.move(2, 300)
const box = async (l: Locator) => (await l.boundingBox())!
const place = (l: Locator) => l.evaluate((e: HTMLElement) => [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight])
const hover = async (page: Page, l: Locator) => { await away(page); await l.hover() }

/** A chat with a finished pair of tool calls and a generated table. */
async function chat(page: Page, script: string) {
  const s = JSON.parse(fs.readFileSync(script, 'utf8'))
  const e = { match: 'look up my tools', steps: [{ tool: 'search_memory', input: { query: 'a' } }, { tool: 'search_memory', input: { query: 'b' } }], final: 'Done looking.' }
  fs.writeFileSync(script, JSON.stringify(Array.isArray(s) ? [...s, e] : { ...s, look: e }))
  await showChat(page)
  await page.locator('.rail-bot').first().click()
  const msg = page.locator('.chat textarea, .chat [contenteditable="true"]').first()
  await expect(page.locator('.chat .msg').first()).toBeVisible() // the history is in before deciding whether an earlier test already filled it
  if (!(await page.locator('.chat .gu-table').count())) {
    await msg.fill('look up my tools'); await msg.press('Enter')
    await expect(page.locator('.chat')).toContainText('Done looking.')
    await msg.fill('Compare these six flights from Boston to Lisbon and let me pick one'); await msg.press('Enter')
    await expect(page.locator('.chat .gu-table').first()).toBeVisible({ timeout: 30_000 }) // a loaded machine can be slow to answer
    await expect(page.locator('.chat').getByText('Done.', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  }
  return msg
}

test('controls light up by the same amount, at once, and leave softly', async ({ page, env }) => {
  await chat(page, env.fakeScript)
  const fill = async (l: Locator) => { await hover(page, l); await expect.poll(() => css(l, 'transition-duration')).toMatch(/^0s/); return css(l, 'background-color') }
  const ctx = page.locator('.cshell .ctx-btn')
  await away(page)
  expect(await css(ctx, 'transition-duration')).toMatch(/^0\.1s/)
  const ghost = page.getByRole('button', { name: 'Open in panel' }).first()
  const a = await fill(ghost), b = await fill(ctx)
  await page.locator('.chat .msg-assistant, .chat .assistant.msg').last().hover()
  const action = page.locator('.chat .msg:hover > .reaction-bar button').first()
  await action.hover()
  const c = await css(action, 'background-color')
  expect(a).toBe(b)
  expect(c).toBe(b)
  const token = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--hv-fill)'; document.querySelector('.chat')!.appendChild(d); const v = getComputedStyle(d).backgroundColor; d.remove(); return v })
  expect(b).toBe(token)
})

test('tool rows, table rows, sort headers and Details rows light up without moving', async ({ page, env }) => {
  await chat(page, env.fakeScript)
  for (const row of [page.locator('.chat .tool-group-head').first(), page.locator('.chat .gu-table').first().locator('tbody tr').nth(1).locator('td').first()]) {
    await row.scrollIntoViewIfNeeded()
    await away(page)
    const rest = await css(row, 'background-color'), was = await place(row)
    await row.hover()
    await expect.poll(() => css(row, 'background-color')).not.toBe(rest)
    expect(await place(row)).toEqual(was)
  }
  const th = page.locator('.chat .gu-table').first().locator('th').nth(1), head = th.locator('button')
  const arrow = () => head.locator('.gu-sort').evaluate((e) => getComputedStyle(e, '::after').visibility)
  await th.scrollIntoViewIfNeeded()
  await away(page)
  const was = await box(th)
  expect(await arrow()).toBe('hidden')
  await head.hover()
  await expect.poll(arrow).toBe('visible')
  expect(await box(th)).toEqual(was)
  await head.click()
  await expect(head).toContainText('▲')
  expect((await box(th)).width).toBeCloseTo(was.width, 0)
  const flush = () => page.locator('.chat .gu-table').first().evaluate((t: HTMLTableElement) => [...t.querySelectorAll<HTMLTableCellElement>('th.num')].map((h) => {
    const right = (el: Element) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let last: Node | null = null; for (let n = w.nextNode(); n; n = w.nextNode()) last = n; const g = document.createRange(); g.selectNodeContents(last!); return g.getBoundingClientRect().right } // the last words, not the hidden arrow's box
    return Math.round(right(h.querySelector('button')!) - right(t.tBodies[0]!.rows[0]!.cells[h.cellIndex]!))
  }))
  const gaps = await flush() // every number heading, sorted or not, ends where its figures do
  expect(gaps.length).toBeGreaterThan(0)
  for (const g of gaps) expect(Math.abs(g)).toBeLessThanOrEqual(1)
  await page.locator('.chat .gu-table th.num button').last().click()
  for (const g of await flush()) expect(Math.abs(g)).toBeLessThanOrEqual(1)

  await openStagePanel(page, 'Details')
  const row = page.locator('.stage-panel .bd-links .pane-row').first()
  await row.scrollIntoViewIfNeeded()
  await away(page)
  const rest = await css(row, 'background-color'), at = await box(row)
  await row.hover()
  await expect.poll(() => css(row, 'background-color')).not.toBe(rest)
  expect(await box(row)).toEqual(at)

  const lit = async (l: Locator) => { await l.scrollIntoViewIfNeeded(); await hover(page, l); await page.waitForTimeout(150); return css(l, 'background-color') }
  const token = (name: string) => page.evaluate((n) => { const d = document.createElement('div'); d.style.background = `var(${n})`; document.querySelector('.stage-panel')!.appendChild(d); const v = getComputedStyle(d).backgroundColor; d.remove(); return v }, name)
  expect(await lit(page.locator('.stage-panel .bd-fold-head').first()), 'a fold row is a row').toBe(await token('--hv-card'))
  const fold = page.locator('.stage-panel .bd-fold-head').first()
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click()
  expect(await lit(page.locator('.stage-panel .ui-tab[aria-selected="false"]').first()), 'a tab on glass').toBe(await token('--hv-fill'))
})

test('icon buttons answer with their glyph and give way when held; rows do not', async ({ page, env }) => {
  const msg = await chat(page, env.fakeScript)
  await msg.fill('hello')
  const send = page.locator('.cshell .send'), glyph = send.locator('svg')
  await away(page)
  await expect.poll(() => css(glyph, 'translate')).toBe('none')
  await send.hover()
  await expect.poll(() => css(glyph, 'translate')).toBe('0px -2px')
  const gear = page.locator('.rail-nav .rail-tile').last()
  await away(page)
  const rest = await css(gear, 'background-image')
  await gear.hover()
  await expect.poll(() => css(gear.locator('svg'), 'rotate')).toBe('30deg')
  expect(await css(gear, 'background-image')).not.toBe(rest)
  expect(await css(gear, 'background-color'), 'the material stays under the fill').toBe(await css(page.locator('.rail-nav .rail-new'), 'background-color'))
  const hovered = await css(gear, 'background-image')
  await page.mouse.down()
  await expect.poll(() => css(gear, 'background-image'), { message: 'held darkens' }).not.toBe(hovered)
  await away(page); await page.mouse.up() // let go elsewhere: nothing opens

  await send.hover(); await page.mouse.down()
  await expect.poll(() => css(send, 'scale')).toBe('0.96')
  await away(page); await page.mouse.up()
  await expect(msg).toHaveValue('hello')
  const row = page.locator('.chat .tool-group-head').first()
  await row.hover(); await page.mouse.down()
  expect(await css(row, 'scale')).toBe('none')
  await away(page); await page.mouse.up()
  const b = await box(send) // 1px inside the edge still counts after the shrink
  await page.mouse.click(b.x + 1, b.y + b.height / 2)
  await expect(msg).toHaveValue('')
})

test('keyboard focus, Reduce Motion, Panel animations off and low effects keep everything still', async ({ page, env }) => {
  await chat(page, env.fakeScript)
  expect(await page.evaluate(() => [window.desktop.environment.lowFx, document.documentElement.hasAttribute('data-lowfx')])).toEqual(['0', false])
  const bot = page.locator('.rail-bot').nth(2), face = bot.locator('.ava-rail')
  const gear = page.locator('.rail-nav .rail-tile').last(), glyph = gear.locator('svg')
  await hover(page, bot)
  await expect.poll(() => css(face, 'transform')).not.toBe('none')
  await away(page)
  await expect.poll(() => css(face, 'transform')).toBe('none')
  await page.locator('.rail-bot').nth(1).focus(); await page.keyboard.press('ArrowDown')
  await expect(bot).toBeFocused()
  expect(await css(bot, 'outline-style')).toBe('solid')
  expect(await css(face, 'transform')).toBe('none')
  await gear.focus()
  expect(await css(glyph, 'rotate')).toBe('none')

  const still = async (what: string) => {
    await hover(page, bot); await page.waitForTimeout(350)
    expect(await css(face, 'transform'), what).toBe('none')
    await away(page)
    const rest = await css(gear, 'background-image')
    await gear.hover()
    await expect.poll(() => css(gear, 'background-image'), { message: `${what}: the fill stays` }).not.toBe(rest)
    expect(await css(glyph, 'rotate'), what).toBe('none')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' }); await still('reduced motion'); await page.emulateMedia({ reducedMotion: null })
  for (const attr of ['data-motion-off', 'data-lowfx']) {
    await page.evaluate((a) => document.documentElement.setAttribute(a, ''), attr); await still(attr)
    await page.evaluate((a) => document.documentElement.removeAttribute(a), attr)
  }
})

test('New Bot, colour swatches, mood chips, More and the coding context button respond', async ({ page }) => {
  const changes = async (l: Locator, prop = 'background-color') => {
    await away(page); await page.waitForTimeout(150)
    const rest = await css(l, prop)
    await l.hover()
    await expect.poll(() => css(l, prop)).not.toBe(rest)
  }
  const add = page.locator('.rail-nav .rail-new')
  await changes(add, 'background-image')
  await add.click()
  await page.getByRole('button', { name: /^Skip/ }).click()
  const ed = page.locator('.ed')
  await changes(ed.locator('.crew-swatch:not(.on)').first(), 'scale')
  await changes(ed.locator('.crew-mood:not(.on)').first(), 'background-image')
  await changes(ed.locator('.ed-more > summary'))
  await page.keyboard.press('Escape')
  await openNewTab(page)
  await page.getByTestId('ntp-start-coding').click()
  await changes(page.locator('.ncs-plus'))
})
