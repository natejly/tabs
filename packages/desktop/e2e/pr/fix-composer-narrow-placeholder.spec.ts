import { test, expect, boxOf, deleteBotsItCreates, type Box } from '../fixtures'

import type { Page } from '@playwright/test'

deleteBotsItCreates()
const SHOTS = process.env.COMPOSER_NARROW_SHOTS

async function openPanel(page: Page) {
  await page.keyboard.press('ControlOrMeta+k') // Bot 01 owns notes.md
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
  await pane.getByRole('tab', { name: 'Library' }).click()
  await pane.getByText('notes.md', { exact: true }).first().click()
  await expect(pane.getByRole('button', { name: 'Back to Files' })).toBeVisible()
}

/** Widest side pane the splitter allows (End key); below 1000 px the pane is a fixed 300 px with no handle. */
async function narrowest(page: Page) {
  const sep = page.getByRole('separator', { name: 'Resize Bot panel' })
  if (await sep.isVisible()) { await sep.focus(); await page.keyboard.press('End') }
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
  expect(box.height, 'two rows at most: text, then controls').toBeLessThan(100)
  const ctl = boxes.filter((x) => x.name !== 'Message')
  const mid = (b: Box) => b.y + b.height / 2
  for (const c of ctl) expect(Math.abs(mid(c.b) - mid(ctl[0]!.b)), `${c.name} shares the controls row`).toBeLessThanOrEqual(4)
  await expect(area).toHaveAttribute('placeholder', /Message/)
  await expect(area).toHaveValue('')
  for (const { name, b } of boxes) {
    expect(b.x, `${name} inside left`).toBeGreaterThanOrEqual(box.x - 0.5)
    expect(b.x + b.width, `${name} inside right`).toBeLessThanOrEqual(box.x + box.width + 0.5)
    expect(b.y, `${name} inside top`).toBeGreaterThanOrEqual(box.y - 0.5)
    expect(b.y + b.height, `${name} inside bottom`).toBeLessThanOrEqual(box.y + box.height + 0.5)
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!.b, boxes[j]!.b), `${boxes[i]!.name} vs ${boxes[j]!.name}`).toBe(false)

  // every control is clickable (not covered by a neighbour)
  for (const name of ['Attach files']) await composer.getByRole('button', { name }).click({ trial: true })
  await composer.locator('.mode-label').click({ trial: true })
  await composer.locator('.composer-model select').click({ trial: true })
  await composer.locator('button.send').click({ trial: true })

  // typed text wraps by words, not letters
  await area.fill('alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima')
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
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
  await narrowest(page)
  const area = page.locator('.composer').getByLabel('Message', { exact: true })
  await expect(area).toHaveAttribute('placeholder', new RegExp(name.slice(0, 20)))
  const a = await boxOf(area)
  expect(a.height, 'one line even with a long name').toBeLessThan(48)
  expect(a.width).toBeGreaterThan(120)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-longname.png` })
})
