import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'

const OUT = process.env.OFFICE_SHOTS ?? ''
const BOT = 'Bot 02'
const FIX = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/office-fidelity/harbor-review.pptx')
const soffice = (() => { try { execFileSync('soffice', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()

test.describe('pptx viewer: exact slides', () => {
  test.beforeAll(async ({ env }) => {
    const hdr = { authorization: `Bearer ${env.token}` }
    const bot = ((await (await fetch(env.url + '/api/agents', { headers: hdr })).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([readFileSync(FIX)]), 'fidelity-deck.pptx')
    const r = await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd })
    if (!r.ok) throw new Error(await r.text())
  })

  test('approximate slides paint at once, then the exact render swaps in; keys, strip and Present work', async ({ page, theme }) => {
    test.skip(!soffice, 'needs LibreOffice')
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-deck.pptx')
    const deck = pane.locator('[data-office="pptx"]')
    await expect(deck).toHaveAttribute('data-slide-count', '4', { timeout: 30_000 })
    await expect(deck).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    await page.waitForTimeout(300)
    const stage = deck.locator('.pptx-fit')
    const box0 = await stage.boundingBox()
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-after-1-first-paint.png` })
    await expect(deck).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
    await expect(deck.locator('canvas.pptx-exact')).toBeVisible()
    const box1 = await stage.boundingBox()
    expect(box1).toEqual(box0) // same stage, no layout jump
    await expect(deck.locator('[data-thumb="pdf"] canvas')).toHaveCount(4)
    await page.waitForTimeout(600)
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-after-2-exact-slide1.png` })

    await expect(deck.getByLabel('Slide 1 of 4')).toBeVisible()
    await deck.focus()
    await page.keyboard.press('ArrowRight')
    await expect(deck.getByLabel('Slide 2 of 4')).toBeVisible()
    await page.keyboard.press('End')
    await expect(deck.getByLabel('Slide 4 of 4')).toBeVisible()
    await page.keyboard.press('Home')
    await page.keyboard.press('PageDown')
    await page.keyboard.press(' ')
    await expect(deck.getByLabel('Slide 3 of 4')).toBeVisible()
    await page.waitForTimeout(600)
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-after-3-exact-chart.png` })
    await deck.locator('.pptx-thumb[aria-label="Slide 4"]').click()
    await expect(deck.getByLabel('Slide 4 of 4')).toBeVisible()
    await deck.locator('.pptx-thumb[aria-label="Slide 1"]').click()

    await deck.getByRole('button', { name: 'Present', exact: true }).click()
    const present = page.locator('[data-present="1"]')
    await expect(present).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(present.getByText('2 / 4')).toBeVisible()
    await present.click()
    await expect(present.getByText('3 / 4')).toBeVisible()
    await present.click({ modifiers: ['Shift'] })
    await expect(present.getByText('2 / 4')).toBeVisible()
    await page.waitForTimeout(500)
    if (OUT) await page.screenshot({ path: `${OUT}/${theme}-after-4-present.png` })
    await page.keyboard.press('Escape')
    await expect(present).toHaveCount(0)
    await expect(deck.getByLabel('Slide 2 of 4')).toBeVisible()
    await deck.focus()
    await page.keyboard.press('F5')
    await expect(present).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(present).toHaveCount(0)
    // Element fullscreen takes the whole window; let it restore before the next test resizes the window.
    await expect.poll(() => page.evaluate(() => !document.fullscreenElement)).toBe(true)
    await page.waitForTimeout(1500)
  })

  test('unsaved text edits show the preview with a note; a save brings the exact render back', async ({ page }) => {
    test.skip(!soffice, 'needs LibreOffice')
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-deck.pptx')
    const deck = pane.locator('[data-office="pptx"]')
    await expect(deck).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
    await deck.getByRole('button', { name: 'Edit slides' }).click()
    const field = deck.getByRole('complementary').getByRole('textbox').first()
    await field.fill('Harbor Analytics: Q3 Review (edited)')
    await field.blur()
    await expect(deck).toHaveAttribute('data-render', 'approx')
    await expect(deck.getByText('Showing a preview of your unsaved edits')).toBeVisible()
    await pane.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(deck.getByText('Showing a preview of your unsaved edits')).toHaveCount(0, { timeout: 15_000 })
    await expect(deck).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
  })

  test('without a renderer the preview stays and a dismissible install hint appears', async ({ page }) => {
    await page.route('**/api/office/info', (r) => r.fulfill({ json: { soffice: false } }))
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-deck.pptx')
    const deck = pane.locator('[data-office="pptx"]')
    await expect(deck).toHaveAttribute('data-slide-count', '4', { timeout: 30_000 })
    const hint = deck.getByText('Install LibreOffice for exact slides')
    await expect(hint).toBeVisible()
    await deck.getByRole('button', { name: 'How' }).click()
    await expect(deck.getByText('brew install --cask libreoffice')).toBeVisible()
    await expect(deck.getByText('sudo apt install libreoffice-impress')).toBeVisible()
    await expect(deck).toHaveAttribute('data-render', 'approx')
    await expect(deck.getByRole('button', { name: 'Present', exact: true })).toHaveCount(0)
    await deck.getByRole('button', { name: 'Dismiss' }).click()
    await expect(hint).toHaveCount(0)
  })
})
