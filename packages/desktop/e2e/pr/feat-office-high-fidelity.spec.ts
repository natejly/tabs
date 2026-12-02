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

const DOCX_FIX = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/office-fidelity/fiscal-review.docx')
const DOCX = 'fiscal-review.docx'

test.describe('docx viewer: exact pages', () => {
  test.beforeAll(async ({ env }) => {
    const hdr = { authorization: `Bearer ${env.token}` }
    const bot = ((await (await fetch(env.url + '/api/agents', { headers: hdr })).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([readFileSync(DOCX_FIX)]), DOCX)
    const r = await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd })
    if (!r.ok) throw new Error(await r.text())
  })

  test('the preview paints first, then the LibreOffice pages swap in; page indicator, jump and zoom work', async ({ page, theme }) => {
    test.skip(!soffice, 'needs LibreOffice')
    const pane = await openLibraryFileFull(page, BOT, DOCX)
    const doc = pane.locator('[data-office="docx"]')
    await expect(doc).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    await expect(doc).toHaveAttribute('data-page-count', /^[2-9]/)
    await page.waitForTimeout(300)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-after-1-first-paint.png` })
    const w0 = (await doc.locator('.docx-host').evaluate((h) => h.shadowRoot!.querySelector('section.docx')!.getBoundingClientRect().width))
    await expect(doc).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
    const pages = doc.locator('.docx-pdf-page')
    await expect(pages).toHaveCount(3)
    await expect(doc.locator('.docx-pdf-page canvas').first()).toBeVisible()
    const w1 = (await pages.first().boundingBox())!.width
    expect(Math.abs(w1 - w0)).toBeLessThan(2) // same width as the preview: no jump on the swap
    await expect(doc.getByLabel('Page 1 of 3')).toBeVisible()
    await page.waitForTimeout(600)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-after-2-exact-pages.png` })

    // The indicator follows the scroll; typing a page number jumps to it.
    const input = doc.getByLabel('Go to page')
    await expect(input).toHaveValue('1')
    await doc.locator('.docx-scroll').evaluate((s) => { const p = s.querySelectorAll('.docx-pdf-page')[1] as HTMLElement; s.scrollTop = p.offsetTop - 20 })
    await expect(input).toHaveValue('2')
    await input.fill('3'); await input.press('Enter')
    await expect(input).toHaveValue('3')
    await expect(doc.locator('.docx-pdf-page').nth(2).locator('canvas')).toBeVisible()
    await page.waitForTimeout(500)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-after-3-page3.png` })
    await input.fill('1'); await input.press('Enter')
    await expect(input).toHaveValue('1')

    // Zoom: Fit, 100%, steps, keys. The pages get wider or narrower; the choice is remembered.
    const width = async () => (await pages.first().boundingBox())!.width
    await doc.getByRole('button', { name: '100%', exact: true }).click()
    await expect.poll(width).toBeCloseTo(816, -1)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-zoom-100.png` })
    await doc.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(width).toBeGreaterThan(850)
    await doc.getByRole('button', { name: 'Zoom out' }).click()
    await doc.getByRole('button', { name: 'Zoom out' }).click()
    await expect.poll(width).toBeLessThan(750)
    await doc.focus()
    const before = await width()
    await page.keyboard.press('ControlOrMeta+=')
    await expect.poll(width).toBeGreaterThan(before + 20)
    await page.keyboard.press('ControlOrMeta+-')
    await expect.poll(width).toBeCloseTo(before, -1)
    await page.keyboard.press('ControlOrMeta+-')
    await expect.poll(width).toBeLessThan(before - 20)
    await page.keyboard.press('ControlOrMeta+0')
    await expect(doc.locator('.office-zoom-pct')).toHaveText('Fit')
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-zoom-fit.png` })
    await doc.getByRole('button', { name: '100%', exact: true }).click()
    expect(await page.evaluate(() => localStorage.getItem('boathouse.office.docxZoom'))).toBe('1')
  })

  test('unsaved text edits show the preview with a note; a save brings the exact pages back', async ({ page }) => {
    test.skip(!soffice, 'needs LibreOffice')
    const pane = await openLibraryFileFull(page, BOT, DOCX)
    const doc = pane.locator('[data-office="docx"]')
    await expect(doc).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
    await doc.getByRole('button', { name: 'Edit text' }).click()
    const field = doc.getByRole('complementary').getByRole('textbox').first()
    await field.fill('Fiscal Year Review (edited)')
    await field.blur()
    await expect(doc).toHaveAttribute('data-render', 'approx')
    await expect(doc.getByText('Showing a preview of your unsaved edits')).toBeVisible()
    await pane.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(doc.getByText('Showing a preview of your unsaved edits')).toHaveCount(0, { timeout: 15_000 })
    await expect(doc).toHaveAttribute('data-render', 'exact', { timeout: 60_000 })
    await expect(doc.locator('.docx-pdf-page')).toHaveCount(3)
  })

  test('without a renderer the preview shows paper-size pages, zoom works, and a dismissible install hint appears', async ({ page, theme }) => {
    await page.route('**/api/office/info', (r) => r.fulfill({ json: { soffice: false } }))
    const pane = await openLibraryFileFull(page, BOT, DOCX)
    const doc = pane.locator('[data-office="docx"]')
    await expect(doc).toHaveAttribute('data-page-count', /^[2-9]/, { timeout: 30_000 })
    await expect(doc).toHaveAttribute('data-render', 'approx')
    const hint = doc.getByText('Install LibreOffice for exact pages')
    await expect(hint).toBeVisible()
    await doc.getByRole('button', { name: 'How' }).click()
    await expect(doc.getByText('sudo apt install libreoffice-writer')).toBeVisible()
    const sec = doc.locator('.docx-host')
    const width = () => sec.evaluate((h) => h.shadowRoot!.querySelector('section.docx')!.getBoundingClientRect().width)
    await doc.getByRole('button', { name: '100%', exact: true }).click()
    await expect.poll(width).toBeCloseTo(816, -1)
    await doc.focus()
    await page.keyboard.press('ControlOrMeta+=')
    await expect.poll(width).toBeGreaterThan(850)
    await page.keyboard.press('ControlOrMeta+0')
    await expect(doc.locator('.office-zoom-pct')).toHaveText('Fit')
    await expect(doc.getByLabel('Go to page')).toHaveValue('1')
    await page.waitForTimeout(400)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-no-renderer.png` })
    await doc.getByRole('button', { name: 'Dismiss' }).click()
    await expect(hint).toHaveCount(0)
  })
})
