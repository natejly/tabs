import type { Page } from '@playwright/test'
import { boxOf, expect, test, viewport, type Box } from '../fixtures'

const mid = (b: Box) => b.y + b.height / 2

async function openBot(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await expect(page.locator('.composer')).toBeVisible()
}

/** Plus sits left of the field; mic sits beside send and matches its size. */
async function row(page: Page, tweaker: boolean) {
  const composer = page.locator('.composer')
  const plus = composer.getByRole('button', { name: 'Attach files' })
  const input = composer.getByRole('textbox', { name: 'Message' })
  const mic = composer.getByRole('button', { name: 'Hands-free voice' })
  const send = composer.getByRole('button', { name: 'Send' })
  await input.fill('one\ntwo\nthree\nfour\nfive\nsix')
  await expect(page.getByText('Hold fn to talk')).toHaveCount(0)
  const [p, t, m, s] = await Promise.all([boxOf(plus), boxOf(input), boxOf(mic), boxOf(send)])
  expect(t.height).toBeGreaterThan(p.height + 8)
  expect(p.x + p.width).toBeLessThanOrEqual(t.x + 1)
  expect(m.x).toBeGreaterThan(t.x)
  expect(m.x + m.width).toBeLessThanOrEqual(s.x + 1)
  expect(s.x - (m.x + m.width)).toBeLessThan(20)
  expect(Math.abs(m.width - s.width)).toBeLessThan(2)
  expect(Math.abs(m.height - s.height)).toBeLessThan(2)
  expect(Math.abs(mid(p) - mid(t))).toBeLessThan(8)
  expect(Math.abs(mid(m) - mid(s))).toBeLessThan(2)
  expect(Math.abs(mid(m) - mid(t))).toBeLessThan(8)
  if (tweaker) {
    const model = await boxOf(composer.getByLabel('Model'))
    expect(model.x).toBeGreaterThan(t.x + t.width - 1)
    expect(model.x + model.width).toBeLessThanOrEqual(m.x + 1)
  } else {
    await expect(composer.getByLabel('Model')).toHaveCount(0)
  }
  const wrap = await boxOf(page.locator('.composer-wrap'))
  const view = await viewport(page)
  expect(wrap.x).toBeGreaterThanOrEqual(-1)
  expect(wrap.x + wrap.width).toBeLessThanOrEqual(view.width + 1)
}

test('composer: plus, field, and a send-sized mic, with and without Tweaker mode', async ({ page }) => {
  await openBot(page)
  await page.waitForFunction(() => !!(window as unknown as { __voice?: { down(): void } }).__voice)
  await page.evaluate(() => (window as unknown as { __voice: { down(): void } }).__voice.down())
  await expect(page.getByRole('status', { name: 'Recording' })).toBeVisible()
  await expect(page.getByText('Hold fn to talk')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { __voice: { up(): void } }).__voice.up())
  await expect(page.getByRole('status', { name: 'Recording' })).toHaveCount(0)

  await row(page, false)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const tweaker = page.getByRole('switch', { name: 'Tweaker mode' })
  await expect(tweaker).toHaveAttribute('aria-checked', 'false')
  await tweaker.click()
  await expect(tweaker).toHaveAttribute('aria-checked', 'true')
  await openBot(page)
  await row(page, true)
})
