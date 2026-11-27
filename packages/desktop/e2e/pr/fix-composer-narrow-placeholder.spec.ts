import { test, expect, boxOf, deleteBotsItCreates, type Box } from '../fixtures'

import type { Page } from '@playwright/test'
import { openStagePanel } from '../stage'

deleteBotsItCreates()
const SHOTS = process.env.COMPOSER_NARROW_SHOTS

/** The Details panel on the Stage; below 1000 px chat and Stage never share the window, so there is no narrow chat column to measure. */
async function showPanel(page: Page) {
  test.skip((await page.evaluate(() => innerWidth)) < 1000, 'chat and Stage show one at a time at 900px')
  return openStagePanel(page, 'Details') // ⌘I plus the pinned Details icon in the top rail (#920)
}

async function openPanel(page: Page) {
  await page.keyboard.press('ControlOrMeta+k') // Bot 01 owns notes.md
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await showPanel(page)
}

/** Widest Stage the divider allows (ArrowLeft grows it, clamped). */
async function narrowest(page: Page) {
  const sep = page.getByRole('separator', { name: 'Resize Stage' })
  if (await sep.isVisible()) { await sep.focus(); for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowLeft') }
  // Measure only once the layout has settled: the pane resize and the web fonts both move the composer's boxes, and a loaded machine finishes them late.
  await page.evaluate(() => document.fonts.ready)
  let last = -1
  await expect.poll(async () => { const w = Math.round((await boxOf(page.locator('.chat'))).width); const same = w === last; last = w; return same }, { intervals: [200] }).toBe(true)
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5

test('composer stays usable at the narrowest chat column', async ({ page }, testInfo) => {
  await openPanel(page)
  await narrowest(page)
  const composer = page.locator('.composer')
  const area = composer.getByLabel('Message', { exact: true })
  await expect(area).toBeVisible()
  const shot = (n: string) => SHOTS ? page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-${n}.png` }) : Promise.resolve()
  await shot('placeholder')
  const col = await boxOf(page.locator('.chat'))
  console.log(`${testInfo.project.name}: chat column ${Math.round(col.width)}px`)

  // placeholder on one line: height is one line, width sane
  const a = await boxOf(area)
  expect(a.height, 'textarea is one line tall').toBeLessThan(48)
  expect(a.width, 'textarea wide enough to read').toBeGreaterThan(120)

  // controls do not overlap or leave the composer box
  const box = await boxOf(composer)
  const ctrls = composer.locator('.composer-row').locator('button, select, textarea')
  const n = await ctrls.count()
  const boxes: { name: string; b: Box }[] = []
  for (let i = 0; i < n; i++) {
    const el = ctrls.nth(i)
    if (!(await el.isVisible())) continue
    boxes.push({ name: (await el.getAttribute('aria-label')) ?? (await el.evaluate((e) => e.tagName)), b: await boxOf(el) })
  }
  expect(boxes.length).toBeGreaterThanOrEqual(4)
  expect(box.height, 'two rows at most: text, then 40px controls').toBeLessThan(130)
  const ctl = boxes.filter((x) => x.name !== 'Message')
  const mid = (b: Box) => b.y + b.height / 2
  for (const c of ctl) expect(Math.abs(mid(c.b) - mid(ctl[0]!.b)), `${c.name} shares the controls row`).toBeLessThanOrEqual(4)
  await expect(area).toHaveAttribute('placeholder', /Message/)
  await expect(area).toHaveValue('')
  // the picker is one button under the field: its label must show whole, inside the wrap
  const picker = page.locator('.composer-meta').getByRole('button', { name: /^Model: / }) // the Model button sits next to the mode picker (#929); there is no Model and plan group
  await expect(picker).toBeVisible()
  expect(await picker.locator('.mp-name').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'default model label shows whole') // +1: scrollWidth rounds up.toBe(true)
  const wrap = await boxOf(page.locator('.composer-wrap'))
  const pb = await boxOf(picker)
  expect(pb.x, 'picker inside left').toBeGreaterThanOrEqual(wrap.x - 0.5)
  expect(pb.x + pb.width, 'picker inside right').toBeLessThanOrEqual(wrap.x + wrap.width + 0.5)
  for (const { name, b } of boxes) {
    expect(b.x, `${name} inside left`).toBeGreaterThanOrEqual(box.x - 0.5)
    expect(b.x + b.width, `${name} inside right`).toBeLessThanOrEqual(box.x + box.width + 0.5)
    expect(b.y, `${name} inside top`).toBeGreaterThanOrEqual(box.y - 0.5)
    expect(b.y + b.height, `${name} inside bottom`).toBeLessThanOrEqual(box.y + box.height + 0.5)
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!.b, boxes[j]!.b), `${boxes[i]!.name} vs ${boxes[j]!.name}`).toBe(false)

  // every control is clickable (not covered by a neighbour)
  for (const name of ['Attach files']) await composer.getByRole('button', { name }).click({ trial: true })
  await page.locator(".composer-meta .mode-label:visible").first().click({ trial: true }) // the mode chip, or the "…" it folds into at this width
  await picker.click({ trial: true })

  // typed text wraps by words, not letters
  await area.fill('alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima')
  await composer.locator('button.send').click({ trial: true }) // Send is disabled while the field is empty, so it is only clickable once something is typed
  await shot('typed')
  const lines = await area.evaluate((el) => {
    const t = el as HTMLTextAreaElement
    return Math.round(t.scrollHeight / parseFloat(getComputedStyle(t).lineHeight))
  })
  expect(lines, 'wraps to a few lines, not one letter per line').toBeLessThan(10)
  expect((await boxOf(area)).width).toBeGreaterThan(120)
})

test('a 40+ character Bot name keeps the placeholder on one line', async ({ page, env }, testInfo) => {
  const name = 'Quarterly Revenue Reconciliation Assistant Bot'
  const r = await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
  expect(r.ok).toBe(true)
  const bot = await r.json() as { id: string }
  // a long model id: the select clips, the control row must still hold
  const m = await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'PATCH', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'anthropic:claude-opus-4-1-20250805-with-an-extremely-long-model-identifier' }) })
  expect(m.ok).toBe(true)
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(name)
    await page.keyboard.press('Enter')
    await showPanel(page)
    await narrowest(page)
    const area = page.locator('.composer').getByLabel('Message', { exact: true })
    await expect(area).toHaveAttribute('placeholder', new RegExp(name.slice(0, 20)))
    const a = await boxOf(area)
    expect(a.height, 'one line even with a long name').toBeLessThan(48)
    expect(a.width).toBeGreaterThan(120)
    const composer = page.locator('.composer')
    expect((await boxOf(composer)).height, 'long name keeps two rows').toBeLessThan(130)
    const picker = page.locator('.composer-meta').getByRole('button', { name: /^Model: / }) // the Model button sits next to the mode picker (#929); there is no Model and plan group
    const wrap = await boxOf(page.locator('.composer-wrap'))
    const pb = await boxOf(picker)
    expect(pb.height, 'the picker stays one line').toBeLessThan(48)
    expect(pb.x, 'picker inside left').toBeGreaterThanOrEqual(wrap.x - 0.5)
    expect(pb.x + pb.width, 'a long model id clips inside the wrap').toBeLessThanOrEqual(wrap.x + wrap.width + 0.5)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-longname.png` })
  } finally {
    // Leave the Bot before it goes: deleted while open, the chat keeps asking the server for it and the 404s land in the next spec's console check.
    await page.keyboard.press('ControlOrMeta+k'); await page.locator('.palette input').fill('Bot 01'); await page.keyboard.press('Enter')
    await expect(page.locator('.composer').getByLabel('Message', { exact: true })).toHaveAttribute('placeholder', /Bot 01/)
    await fetch(`${env.url}/api/agents/${bot.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${env.token}` } })
  }
})
