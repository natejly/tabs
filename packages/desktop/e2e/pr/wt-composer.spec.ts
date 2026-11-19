import type { Page } from '@playwright/test'
import { boxOf, expect, test, viewport, type Box } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const mid = (b: Box) => b.y + b.height / 2
const bottom = (b: Box) => b.y + b.height

async function openBot(page: Page) {
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}

/** The field takes the top line; plus, the chips, mic and send share the bottom line (T3 layout), and mic matches send's size. */
async function row(page: Page, _dev: boolean) {
  const composer = page.locator('.composer')
  const plus = composer.getByRole('button', { name: 'Attach files' })
  const input = composer.getByRole('textbox', { name: 'Message' })
  const mic = composer.getByRole('button', { name: 'Hands-free voice' })
  const send = composer.getByRole('button', { name: 'Send' })
  await input.fill('one\ntwo\nthree\nfour\nfive\nsix')
  let prev = -1 // the field grows with the draft: measure once the send button stopped moving
  await expect.poll(async () => { const y = (await boxOf(send)).y; const still = y === prev; prev = y; return still }).toBe(true)
  await expect(page.getByText('Hold fn to talk')).toHaveCount(0)
  const [p, t, m, s] = await Promise.all([boxOf(plus), boxOf(input), boxOf(mic), boxOf(send)])
  expect(t.height).toBeGreaterThan(p.height + 8)
  expect(p.y).toBeGreaterThanOrEqual(t.y + t.height - 1) // the controls line sits under the field
  expect(m.x).toBeGreaterThan(p.x)
  expect(m.x + m.width).toBeLessThanOrEqual(s.x + 1)
  expect(s.x - (m.x + m.width)).toBeLessThan(20)
  expect(Math.abs(m.width - s.width)).toBeLessThan(2)
  expect(Math.abs(m.height - s.height)).toBeLessThan(2)
  // The row is bottom-aligned (owner decision, align-items: flex-end): the controls sit on the field's bottom edge as it grows.
  expect(Math.abs(mid(p) - mid(m))).toBeLessThan(8) // plus, mic and send share the bottom line
  expect(Math.abs(mid(m) - mid(s))).toBeLessThan(2)
  expect(m.y).toBeGreaterThanOrEqual(t.y + t.height - 1) // mic and send sit on the controls line under the field
  expect(s.y).toBeGreaterThanOrEqual(t.y + t.height - 1)
  // The model picker is one button in the meta row under the field, in plain mode and Dev mode alike.
  const picker = page.locator('.composer-meta').getByRole('button', { name: /^Model: / }) // the Model button sits next to the mode picker (#929); there is no Model and plan group
  await expect(picker).toBeVisible() // it mounts once the model list has loaded
  const model = await boxOf(picker)
  expect(model.y).toBeGreaterThanOrEqual(t.y + t.height - 1) // under the field, not in the row
  expect(model.x).toBeLessThan(t.x + t.width)
  const wrap = await boxOf(page.locator('.composer-wrap'))
  const view = await viewport(page)
  expect(wrap.x).toBeGreaterThanOrEqual(-1)
  expect(wrap.x + wrap.width).toBeLessThanOrEqual(view.width + 1)
  expect(model.x + model.width).toBeLessThanOrEqual(wrap.x + wrap.width + 1)
}

test('composer: plus, field, and a send-sized mic, with and without Dev mode ', async ({ page }) => {
  await openBot(page)
  await page.waitForFunction(() => !!(window as unknown as { __voice?: { down(): void } }).__voice)
  await page.evaluate(() => { (window as unknown as { __voiceMockAudio?: boolean }).__voiceMockAudio = true }) // no microphone in the rig: getUserMedia fails, so record against the mock
  await page.evaluate(() => (window as unknown as { __voice: { down(): void } }).__voice.down())
  await expect(page.getByRole('status', { name: 'Recording' })).toBeVisible()
  await expect(page.getByText('Hold fn to talk')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { __voice: { up(): void } }).__voice.up())
  await expect(page.getByRole('status', { name: 'Recording' })).toHaveCount(0)

  await row(page, false)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced') // the Dev mode switch is on Advanced
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  await expect(dev).toHaveAttribute('aria-checked', 'false')
  await dev.click()
  await expect(dev).toHaveAttribute('aria-checked', 'true')
  await openBot(page)
  await row(page, true)
})
