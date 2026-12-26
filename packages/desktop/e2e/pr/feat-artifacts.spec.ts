import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'

// Charts answer the pointer, keys and touch; cards keep their buttons until asked; a diagram opened larger pans and zooms.
const SHOTS = process.env.ARTIFACT_SHOTS
const DATA = { m: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], s: [{ name: 'North', values: [42, 51, 47, 60, 66, 71] }, { name: 'South', values: [35, 33, 41, 44, 52, 49] }] }
const SPEC = `root = Stack([Row([Stat("Total", 125, "USD", null, 100, "up"), Stat("Spend", 90, "USD", null, 100, "up"), Stat("Margin", 12, "%", null, 9)]), Chart("bar", data.m, data.s, "Ledger export, as of 1 June"), Chart("line", data.m, data.s), Chart("pie", ["Rent","Food","Fun"], [{name:"Spend", values:[1200,450,200]}])])`
const TSX = `import { BarChart, LineChart } from 'boathouse/canvas'
export default function Canvas() {
  return <div><BarChart data={[{label:'Jan',value:12},{label:'Feb',value:19},{label:'Mar',value:7}]} /><LineChart series={[{name:'North',data:[{label:'Jan',value:4},{label:'Feb',value:9},{label:'Mar',value:6}]},{name:'South',data:[{label:'Jan',value:8},{label:'Feb',value:3},{label:'Mar',value:11}]}]} /></div>
}
`
// a gap in the data, a gap in a pie, and a series name longer than the card
const LONG = 'The northern and western territories together with all of their outlying islands '.repeat(3).trim()
const GAPS_SPEC = `root = Stack([Chart("bar", ["a","b"], [{name:"${LONG}", values:[1,2]}, {name:"South", values:[3,4]}]), Chart("pie", ["Rent","Gap"], [{name:"Spend", values:[1200,null]}])])`
const GAPS_TSX = `import { BarChart, LineChart } from 'boathouse/canvas'
export default function Canvas() {
  return <div><BarChart data={[{label:'Jan',value:12},{label:'Feb',value:null}]} /><LineChart series={[{name:'${LONG}',data:[{label:'Jan',value:4},{label:'Feb',value:null}]}]} /></div>
}
`
const MERMAID = 'Flow:\n\n```mermaid\nflowchart LR\n  A[Draft] --> B[Review] --> C[Approve] --> D[Publish] --> E[Announce] --> F[Archive]\n```\n'

async function start(page: Page, env: { url: string; token: string; fakeScript: string }, boot: () => Promise<void>, name: string) {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['art-ui'] = { match: 'artifacts widget', tool: 'ui_render', input: { title: 'Sales by region', spec: SPEC, data: DATA } }
  script['art-canvas'] = { match: 'artifacts canvas', tool: 'canvas_create', input: { title: 'Venue numbers', tsx: TSX } }
  script['art-gaps'] = { match: 'artifacts gaps', tool: 'ui_render', input: { title: 'Gaps', spec: GAPS_SPEC } }
  script['art-gaps-canvas'] = { match: 'canvas with gaps', tool: 'canvas_create', input: { title: 'Gap canvas', tsx: GAPS_TSX } }
  script['art-diagram'] = { match: 'artifacts diagram', tool: 'none', input: {}, reply: MERMAID }
  writeFileSync(env.fakeScript, JSON.stringify(script))
  const cur = await call('GET', '/api/settings')
  await call('PUT', '/api/settings', { ...cur, loop: { ...cur.loop, toolSearch: 'off' } })
  const a = await call('POST', '/api/agents', { name })
  await call('PATCH', `/api/agents/${a.id}`, { plugins: [...new Set([...(a.plugins ?? []), 'genui', 'canvas'])] })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  const box = page.locator(`.composer textarea[placeholder^="Message ${name}"]`)
  await expect(box).toBeVisible()
  return async (text: string) => { await box.fill(text); await box.press('Enter') }
}
/** A new artifact opens itself beside the chat: close it, the chat's card is what is looked at. */
async function closeStage(page: Page) {
  const on = page.locator('.chat-stage[data-stage="on"]')
  if (await on.waitFor({ timeout: 2500 }).then(() => true, () => false)) { await page.keyboard.press('ControlOrMeta+w'); await expect(on).toHaveCount(0) }
}
const shot = async (page: Page, info: TestInfo, name: string) => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(400) // the fades
  await page.screenshot({ path: join(SHOTS, `${name}-${info.project.name}.png`) })
}
const opacityOf = (el: import('@playwright/test').Locator) => el.evaluate((e) => getComputedStyle(e).opacity)

test('widget charts answer the pointer, the keys, the legend and a tap; the card keeps quiet and its size', async ({ page, env, boot }, info) => {
  const send = await start(page, env, boot, 'Plot')
  await send('artifacts widget')
  const card = page.locator(`${SHOWN_CHAT} .transcript .gu-card-chat:not([aria-busy])`).first()
  await expect(card.locator('.gu-chart')).toHaveCount(3, { timeout: 30_000 })
  await closeStage(page)
  const [bar, line, pie] = [card.locator('.gu-chart').nth(0), card.locator('.gu-chart').nth(1), card.locator('.gu-chart').nth(2)]

  // the number tiles and the source line
  await expect(card.locator('.gu-change').nth(0)).toHaveText('▲ +25% from 100')
  await expect(card.locator('.gu-delta.ok')).toHaveCount(1)
  await expect(card.locator('.gu-delta.bad')).toHaveText('▼ -10%')
  await expect(card.locator('.gu-change').nth(2)).toHaveText('▲ +3 pts from 9')
  await expect(card.getByText('Source: Ledger export, as of 1 June')).toBeVisible()

  // at rest: title and version, no buttons
  const acts = card.locator('.card-acts')
  await card.locator('.gu-card-head').scrollIntoViewIfNeeded()
  await page.mouse.move(5, 500)
  await expect.poll(() => opacityOf(acts)).toBe('0')
  await shot(page, info, 'widget-rest')
  await acts.getByRole('button', { name: 'Open in panel' }).focus()
  await expect.poll(() => opacityOf(acts)).toBe('1')
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await expect.poll(() => opacityOf(acts)).toBe('0')

  // pointer over the second band: its values, the rest faded, nothing moves
  await bar.scrollIntoViewIfNeeded()
  const before = (await card.boundingBox())!
  const feb = (await bar.locator('rect').nth(1).boundingBox())!
  await page.mouse.move(feb.x + feb.width / 2, feb.y - 20) // above the bar: the whole band answers
  const tip = bar.locator('.gu-tip')
  await expect(tip).toHaveText('FebNorth51South33')
  await expect(bar.locator('rect.gu-dim')).toHaveCount(10)
  await expect.poll(() => opacityOf(acts)).toBe('1')
  const after = (await card.boundingBox())!
  expect([after.width, after.height]).toEqual([before.width, before.height])
  await shot(page, info, 'widget-bar-hover')
  await page.mouse.move(5, 500)
  await expect(bar.locator('rect.gu-dim')).toHaveCount(0)

  // keys
  await bar.focus()
  await page.keyboard.press('ArrowRight')
  await expect(tip).toHaveText('JanNorth42South35')
  await page.keyboard.press('End')
  await expect(tip).toHaveText('JunNorth71South49')
  const tipBox = (await tip.boundingBox())!, figBox = (await bar.boundingBox())!
  expect(tipBox.x).toBeGreaterThanOrEqual(figBox.x)
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(figBox.x + figBox.width + 1)
  await shot(page, info, 'widget-bar-keys')
  await page.keyboard.press('Escape')
  await expect(tip).toHaveText('')
  await expect(bar.locator('rect.gu-dim')).toHaveCount(0)

  // legend: point to single out, click to hide, the last one stays
  const south = bar.getByRole('button', { name: 'South' })
  await south.hover()
  await expect(bar.locator('rect.gu-dim[data-s="0"]')).toHaveCount(6)
  await expect(bar.locator('rect.gu-dim')).toHaveCount(6)
  await south.click()
  await expect(bar.locator('rect')).toHaveCount(6)
  await expect(south).toHaveAttribute('aria-pressed', 'false')
  await shot(page, info, 'widget-legend-hidden')
  await bar.getByRole('button', { name: 'North' }).click()
  await expect(bar.locator('rect')).toHaveCount(6)
  await south.click()
  await expect(bar.locator('rect')).toHaveCount(12)

  // line: a crosshair and bigger points
  await line.scrollIntoViewIfNeeded()
  const pt = (await line.locator('circle').nth(3).boundingBox())!
  await page.mouse.move(pt.x + pt.width / 2, pt.y + 30)
  await expect(line.locator('.gu-cross')).toHaveCount(1)
  await expect(line.locator('circle[r="5"]')).toHaveCount(2)
  await expect(line.locator('.gu-tip')).toHaveText('AprNorth60South44')
  await shot(page, info, 'widget-line-hover')

  // pie: the slice under the pointer
  await pie.scrollIntoViewIfNeeded()
  await pie.locator('[data-i="1"]').hover()
  await expect(pie.locator('.gu-tip')).toHaveText('FoodSpend450 (24.3%)')
  await expect(pie.locator('.gu-mark.gu-dim')).toHaveCount(2)
  await shot(page, info, 'widget-pie-hover')

  // a tap shows and stays, a tap elsewhere puts it away
  await bar.scrollIntoViewIfNeeded()
  const cdp = await page.context().newCDPSession(page)
  const tap = async (x: number, y: number) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) }
  const mar = (await bar.locator('rect').nth(2).boundingBox())!
  await tap(mar.x + mar.width / 2, mar.y + 20)
  await expect(tip).toHaveText('MarNorth47South41')
  await tap((await card.boundingBox())!.x - 6, mar.y + 20) // the chat's own margin, at any window width
  await expect(tip).toHaveText('')

  // full screen and back
  await card.locator('.gu-card-head').scrollIntoViewIfNeeded()
  await card.locator('.gu-card-head').hover()
  await card.getByRole('button', { name: 'Full screen' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe('gu-card-chat')
  await shot(page, info, 'widget-fullscreen')
  await card.getByRole('button', { name: 'Full screen' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()

  // the height is kept for the next time it is drawn
  await expect.poll(() => page.evaluate(() => localStorage.getItem('boathouse.cardHeights') ?? '')).toContain('"ui.')
})

test('canvas charts answer the pointer, and a canvas card starts again at its height', async ({ page, env, boot }, info) => {
  const send = await start(page, env, boot, 'Easel')
  await send('artifacts canvas')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await closeStage(page)
  await card.scrollIntoViewIfNeeded()
  const frame = card.frameLocator('iframe')
  const [bar, line] = [frame.locator('.bh-chart').nth(0), frame.locator('.bh-chart').nth(1)]
  await expect(bar.locator('rect')).toHaveCount(3)
  await page.mouse.move(5, 500)
  const acts = card.locator('.card-acts')
  await expect.poll(() => opacityOf(acts)).toBe('0')
  await shot(page, info, 'canvas-rest')
  await bar.locator('rect').nth(1).hover()
  await expect(bar.locator('.bh-tip')).toHaveText('Feb19')
  await expect(bar.locator('.bh-dim')).toHaveCount(2)
  // the frame runs in its own process, so the card is pointed at by its header
  await card.locator('.canvas-card-head').hover()
  await expect.poll(() => opacityOf(acts)).toBe('1')
  await bar.locator('rect').nth(1).hover()
  await shot(page, info, 'canvas-bar-hover')
  await line.getByRole('button', { name: 'South' }).click()
  await expect(line.locator('polyline')).toHaveCount(1)
  await line.focus()
  await line.press('ArrowRight')
  await expect(line.locator('.bh-tip')).toHaveText('JanNorth4')
  await shot(page, info, 'canvas-line-keys')

  // zoomed: the percent stays on the card after the pointer leaves
  await card.locator('.canvas-card-head').hover()
  await card.getByRole('button', { name: 'Zoom in' }).click()
  await page.mouse.move(5, 500)
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await expect(card.getByRole('button', { name: 'Reset zoom' })).toBeVisible()
  await expect.poll(() => opacityOf(card.getByRole('button', { name: 'Reset zoom' }))).toBe('1')
  await shot(page, info, 'canvas-zoomed')

  // away and back: the embed is as tall at once, and does not collapse while the frame loads
  const embed = card.locator('.resizable-embed')
  const tall = (await embed.boundingBox())!.height
  expect(tall).toBeGreaterThan(300)
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Easel')
  await page.keyboard.press('Enter')
  await expect(card).toBeVisible()
  await closeStage(page)
  const heights: number[] = []
  for (let i = 0; i < 12; i++) { heights.push((await embed.boundingBox())!.height); await page.waitForTimeout(200) }
  expect(Math.min(...heights)).toBeGreaterThan(tall - 8)
})

test('a diagram opened larger fits, zooms at the pointer, pans and fits again', async ({ page, env, boot }, info) => {
  const send = await start(page, env, boot, 'Flow')
  await send('artifacts diagram')
  const inline = page.locator(`${SHOWN_CHAT} .transcript .mermaid-img img`)
  await expect(inline).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Open larger' }).click()
  const stage = page.locator('.panzoom'), img = stage.locator('img'), pct = stage.locator('.panzoom-pct')
  await expect(img).toBeVisible()
  await expect(stage).toBeFocused()
  const value = async () => parseInt((await pct.textContent())!, 10)
  const fit = await value()
  await page.waitForTimeout(500) // the dialog grows in
  const room = (await stage.boundingBox())!, at0 = (await img.boundingBox())!
  expect(at0.width).toBeGreaterThan((await inline.boundingBox())!.width) // larger than in the reply
  await expect.poll(async () => Math.abs((await img.boundingBox())!.x - (await stage.boundingBox())!.x - 24)).toBeLessThan(1.5) // once the dialog has finished growing in
  await shot(page, info, 'diagram-fit')
  await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2)
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100); await page.keyboard.up('Control')
  await expect.poll(value).toBeGreaterThan(fit * 1.5) // both notches have landed
  const zoomed = (await img.boundingBox())!
  await page.mouse.down(); await page.mouse.move(room.x + room.width / 2 + 80, room.y + room.height / 2 + 40); await page.mouse.up()
  const dragged = (await img.boundingBox())!
  expect(Math.round(dragged.x - zoomed.x)).toBe(80)
  await shot(page, info, 'diagram-zoomed')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => Math.round((await img.boundingBox())!.x - dragged.x)).toBe(-48)
  await page.keyboard.press('0')
  await expect.poll(value).toBe(fit)
  await stage.dblclick({ position: { x: room.width / 2, y: room.height / 2 } })
  await expect.poll(value).toBeGreaterThan(fit * 1.9)
  await stage.dblclick({ position: { x: room.width / 2, y: room.height / 2 } })
  await expect.poll(value).toBe(fit)
  await page.keyboard.press('+')
  await expect.poll(value).toBeGreaterThan(fit)
  await stage.getByRole('button', { name: 'Fit' }).click()
  await expect.poll(value).toBe(fit)
  await page.keyboard.press('Escape')
  await expect(stage).toHaveCount(0)
})

/** The tooltip stays inside its chart, and nothing in it runs out of the tooltip. */
const fits = (chart: import('@playwright/test').Locator, cls: string) => chart.evaluate((f, c) => {
  const tip = f.querySelector<HTMLElement>(`.${c}-tip`)!, a = f.getBoundingClientRect(), b = tip.getBoundingClientRect()
  return b.left >= a.left - 1 && b.right <= a.right + 1 && tip.scrollWidth <= tip.clientWidth + 1
}, cls)

test('gaps in the data and very long names: no made-up zero, nothing spills, a canvas still draws', async ({ page, env, boot }, info) => {
  const send = await start(page, env, boot, 'Gappy')
  await send('artifacts gaps')
  const card = page.locator(`${SHOWN_CHAT} .transcript .gu-card-chat:not([aria-busy])`).first()
  await expect(card.locator('.gu-chart')).toHaveCount(2, { timeout: 30_000 })
  await closeStage(page)
  const [bar, pie] = [card.locator('.gu-chart').nth(0), card.locator('.gu-chart').nth(1)]
  await bar.focus()
  await page.keyboard.press('End')
  await expect(bar.locator('.gu-tip')).toContainText('outlying islands')
  await expect.poll(() => fits(bar, 'gu')).toBe(true)
  await shot(page, info, 'long-name')
  await pie.focus()
  await page.keyboard.press('End')
  await expect(pie.locator('.gu-tip')).toHaveText('GapSpendNo data')

  await send('canvas with gaps')
  const canvas = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(canvas).toBeVisible({ timeout: 30_000 })
  await closeStage(page)
  await canvas.scrollIntoViewIfNeeded()
  const charts = canvas.frameLocator('iframe').locator('.bh-chart')
  await expect(charts).toHaveCount(2)
  await charts.nth(0).press('End')
  await expect(charts.nth(0).locator('.bh-tip')).toHaveText('Feb-')
  await charts.nth(1).press('Home')
  await expect.poll(() => fits(charts.nth(1), 'bh')).toBe(true)
})
