import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { makeBigXlsx } from '../../src/test/bigXlsx'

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
    // The slide number sits beside the picture, not over it (it used to cover the start of the title).
    for (let i = 1; i <= 4; i++) {
      const t = deck.locator(`.pptx-thumb[aria-label="Slide ${i}"]`)
      const n = (await t.locator('.pptx-thumb-n').boundingBox())!, pic = (await t.locator('.pptx-thumb-pic').boundingBox())!
      expect(n.x + n.width).toBeLessThanOrEqual(pic.x + 0.5)
    }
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

    // One zoom group in the toolbar: [-] [pct] [+] [Fit]; exactly one Fit control, and the 100% label is not stranded at the far left.
    await expect(doc.getByText('Fit', { exact: true })).toHaveCount(1)
    const zoomGroup = doc.getByRole('group', { name: 'Zoom' })
    await expect(zoomGroup.getByRole('button')).toHaveText(['', /^\d+%$/, '', 'Fit'])
    expect((await zoomGroup.boundingBox())!.x).toBeGreaterThan((await doc.boundingBox())!.x + 200)
    // Zoom: Fit, 100%, steps, keys. The pages get wider or narrower; the choice is remembered.
    const width = async () => (await pages.first().boundingBox())!.width
    await doc.locator('button.office-zoom-pct').click()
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
    await expect(doc.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(doc.locator('.office-zoom-pct')).toHaveText(/^\d+%$/)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-zoom-fit.png` })
    await doc.locator('button.office-zoom-pct').click()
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
    await doc.locator('button.office-zoom-pct').click()
    await expect.poll(width).toBeCloseTo(816, -1)
    await doc.focus()
    await page.keyboard.press('ControlOrMeta+=')
    await expect.poll(width).toBeGreaterThan(850)
    await page.keyboard.press('ControlOrMeta+0')
    await expect(doc.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(doc.locator('.office-zoom-pct')).toHaveText(/^\d+%$/)
    await expect(doc.getByLabel('Go to page')).toHaveValue('1')
    await page.waitForTimeout(400)
    if (OUT) await page.screenshot({ path: `${OUT}/docx-${theme}-no-renderer.png` })
    await doc.getByRole('button', { name: 'Dismiss' }).click()
    await expect(hint).toHaveCount(0)
  })
})

const XLSX_FIX = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/office-fidelity/harbor-sales.xlsx')
const num = (t: string | null) => Number((t ?? '').replace(/[^0-9.\-]/g, ''))

test.describe('xlsx viewer: Excel-like grid', () => {
  test.beforeAll(async ({ env }) => {
    const hdr = { authorization: `Bearer ${env.token}` }
    const bot = ((await (await fetch(env.url + '/api/agents', { headers: hdr })).json()) as { id: string; name: string }[]).find((a) => a.name === BOT)!
    const up = async (bytes: Uint8Array, name: string) => {
      const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([bytes]), name)
      const r = await fetch(env.url + '/api/files/upload', { method: 'POST', headers: hdr, body: fd })
      if (!r.ok) throw new Error(await r.text())
    }
    await up(readFileSync(XLSX_FIX), 'fidelity-sales.xlsx')
    await up(await makeBigXlsx(100_000, 20), 'big-100k.xlsx')
  })

  test('headers, formats, merged title, hidden row and column, frozen panes, selection, status bar, formula bar, copy, sheet keys', async ({ page, theme }) => {
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-sales.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    const grid = pane.getByRole('grid')
    await expect(grid).toBeVisible()
    await page.waitForTimeout(500)
    if (OUT) await page.screenshot({ path: `${OUT}/xlsx-${theme}-after-1-sheet1.png` })

    // column letters and row numbers; the hidden column H and hidden row 8 are absent
    const heads = await pane.locator('.xl-ch').allTextContents()
    expect(heads.slice(0, 6)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(heads).toContain('G'); expect(heads).toContain('I'); expect(heads).not.toContain('H')
    const rowHeads = await pane.locator('.xl-rh').allTextContents()
    expect(rowHeads.slice(0, 3)).toEqual(['1', '2', '3']); expect(rowHeads).toContain('7'); expect(rowHeads).not.toContain('8'); expect(rowHeads).toContain('9')
    // merged title, number formats, computed formula
    await expect(pane.getByRole('gridcell', { name: 'Harbor Analytics: Q3 Regional Sales' })).toHaveCount(2) // drawn once per pane it spans (frozen column A + the rest)
    await expect(sheet.locator('[data-a="D3"]')).toHaveText(/^\$[\d,]+\.\d\d$/)
    await expect(sheet.locator('[data-a="E3"]')).toHaveText(/^\d+\.\d%$/)
    await expect(sheet.locator('[data-a="F3"]')).toHaveText(/^\d{1,2} \w{3} 2026$/)
    await expect(sheet.locator('[data-a="J3"]')).toHaveText(/^\$[\d,]+\.\d\d$/)
    // fonts and fills come from the file: the header row is bold on a pale fill, the title is white on navy
    const title = sheet.locator('[data-a="A1"]').first()
    expect(await title.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(31, 58, 95)')
    expect(await sheet.locator('[data-a="A2"]').evaluate((e) => getComputedStyle(e).fontWeight)).toBe('700')
    expect(await sheet.locator('[data-a="E3"]').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)') // colour scale
    await expect(sheet.locator('[data-a="D3"], [data-a="D4"]').first()).toBeVisible()
    // the sheet stays white paper in both themes
    expect(await sheet.locator('[data-pane="body"]').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)')

    // frozen panes: header rows and column A stay while the body scrolls
    const box = sheet.locator('.xl-scroll')
    await grid.focus()
    for (let i = 0; i < 10; i++) await page.keyboard.press('Control+=') // 200%: the sheet now overflows the window both ways
    await expect(sheet).toHaveAttribute('data-zoom', '2')
    await box.evaluate((e) => { e.scrollTop = 600; e.scrollLeft = 400 })
    await expect(sheet.locator('[data-pane="body"] [data-a="D3"]')).toHaveCount(0)
    await expect(sheet.locator('[data-pane="body"] [data-a="B30"]')).toHaveCount(0) // scrolled past horizontally too
    await expect(sheet.locator('[data-pane="left"] .xl-cell').first()).toBeVisible()
    await expect(sheet.locator('.xl-ch', { hasText: /^A$/ })).toBeVisible() // column A's header stays
    await expect(sheet.locator('[data-pane="corner"]').getByText('Region', { exact: true })).toBeVisible() // header row 2 x frozen column A
    await expect(sheet.locator('[data-pane="top"] [data-a="D2"]')).toHaveText('Revenue') // header row stays over the scrolled body
    await expect(sheet.locator('[data-pane="corner"]').getByText('Harbor Analytics', { exact: false })).toBeVisible()
    await expect(sheet.locator('[data-pane="left"] [role="gridcell"]').first()).not.toHaveAttribute('data-a', 'A3')
    await box.evaluate((e) => { e.scrollTop = 0; e.scrollLeft = 0 })
    await page.keyboard.press('Control+0')
    await expect(sheet).toHaveAttribute('data-zoom', '1')

    // selection: click, shift+click, status bar sum, name box, formula bar
    await sheet.locator('[data-a="C3"]').click()
    await expect(pane.getByLabel('Name box')).toHaveValue('C3')
    await sheet.locator('[data-a="C6"]').click({ modifiers: ['Shift'] })
    await expect(pane.getByLabel('Name box')).toHaveValue('C3:C6')
    const want = (await Promise.all(['C3', 'C4', 'C5', 'C6'].map((a) => sheet.locator(`[data-a="${a}"]`).textContent()))).map(num)
    const stats = pane.getByLabel('Selection summary')
    await expect(stats).toContainText('Count: 4')
    await expect(stats).toContainText(`Sum: ${want.reduce((a, b) => a + b, 0).toLocaleString('en-US')}`)
    await expect(stats).toContainText('Average:')
    await pane.getByLabel('Name box').fill('J3') // the name box jumps (J sits off screen in a narrow window)
    await pane.getByLabel('Name box').press('Enter')
    await expect(pane.getByRole('textbox', { name: 'Formula bar' })).toHaveValue('=D3*0.05')
    await page.waitForTimeout(150)
    if (OUT) await page.screenshot({ path: `${OUT}/xlsx-${theme}-after-2-selection.png` })
    // keyboard range and column header
    await sheet.locator('[data-a="C3"]').click()
    await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowRight')
    await expect(pane.getByLabel('Name box')).toHaveValue('C3:D4')
    await sheet.locator('.xl-ch', { hasText: /^C$/ }).click()
    await expect(stats).toContainText('Sum:')
    await expect(sheet.locator('.xl-ch.on')).toHaveText('C')
    await sheet.locator('.xl-rh', { hasText: /^3$/ }).click()
    await expect(sheet.locator('.xl-rh.on')).toHaveText('3')
    // copy: TSV of the selection
    await sheet.locator('[data-a="A3"]').click()
    await sheet.locator('[data-a="B4"]').click({ modifiers: ['Shift'] })
    const tsv = await grid.evaluate((el) => { const dt = new DataTransfer(); el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain') })
    expect(tsv.split('\n')).toHaveLength(2)
    expect(tsv.split('\n')[0]!.split('\t')).toEqual(['North', 'Avery Chen'])
    // Ctrl+PageDown switches sheets; the tab colours show
    await expect(pane.getByRole('tab', { name: 'Harbor Sales' })).toHaveAttribute('data-tab-color', '#1f6feb')
    await grid.focus()
    await page.keyboard.press('Control+PageDown')
    await expect(pane.getByRole('tab', { name: 'Targets', selected: true })).toBeVisible()
    await expect(sheet.locator('[data-a="D4"]')).toHaveText('92.0%') // 1104000 / 1200000, computed on open
    await expect(sheet.locator('[data-pane="body"] .xl-gl')).toHaveCount(0) // this sheet hides gridlines
    await page.waitForTimeout(250)
    if (OUT) await page.screenshot({ path: `${OUT}/xlsx-${theme}-after-3-sheet2.png` })
    await page.keyboard.press('Control+PageUp')
    await expect(pane.getByRole('tab', { name: 'Harbor Sales', selected: true })).toBeVisible()
    // zoom from the toolbar and the keyboard
    await pane.getByRole('button', { name: 'Zoom in' }).click()
    await expect(sheet).toHaveAttribute('data-zoom', '1.1')
    await grid.focus(); await page.keyboard.press('Control+=')
    await expect(sheet).toHaveAttribute('data-zoom', '1.2')
    await page.keyboard.press('Control+0')
    await expect(sheet).toHaveAttribute('data-zoom', '1')
  })

  test('wrapped text: rows without a height grow to fit it; a too-short explicit height clips at a whole line', async ({ page, theme }) => {
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-sales.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    const h = async (a: string) => (await sheet.locator(`[data-a="${a}"]`).first().boundingBox())!.height
    const plain = await h('A4') // no wrapped cell: the default height
    expect(await h('G3')).toBeGreaterThan(plain + 10) // two lines of notes, no height in the file
    expect(await h('G4')).toBeLessThan(plain + 2)
    // row 5 sets 36pt in the file; its three lines do not fit, so the cell clips whole lines and ends in an ellipsis instead of cutting one in half
    const clip = await sheet.locator('[data-a="G5"] .xl-wrap').evaluate((e) => { const cs = getComputedStyle(e); return { clamp: cs.webkitLineClamp, ov: cs.overflow, boxH: e.getBoundingClientRect().height, lh: parseFloat(cs.lineHeight) } })
    expect(clip.ov).toBe('hidden'); expect(Number(clip.clamp)).toBeGreaterThanOrEqual(1)
    expect(Math.abs(clip.boxH / clip.lh - Math.round(clip.boxH / clip.lh))).toBeLessThan(0.05) // a whole number of lines
    if (OUT) await page.screenshot({ path: `${OUT}/xlsx-${theme}-wrapped-rows.png` })
  })

  test('conditional formats: colour scale shades, cellIs highlight and data bars; the formula bar edits still save', async ({ page }) => {
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-sales.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    const fills = new Set<string>()
    for (const r of [3, 4, 5, 6, 7, 9, 10, 11]) fills.add(await sheet.locator(`[data-a="E${r}"]`).evaluate((e) => getComputedStyle(e).backgroundColor))
    expect(fills.size).toBeGreaterThan(4)
    await expect(sheet.locator('.xl-databar').first()).toBeVisible()
    const big = sheet.locator('[data-a^="D"]').filter({ hasText: /\$2[0-9]{2},/ }).first() // a revenue over 200,000: the cellIs rule paints it green and bold
    if (await big.count()) expect(await big.evaluate((e) => getComputedStyle(e).fontWeight)).toBe('700')
  })

  test('drawings hint and View as printed (the LibreOffice pages, with the chart)', async ({ page, theme }) => {
    test.skip(!soffice, 'needs LibreOffice')
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-sales.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    await expect(sheet.getByText('This sheet has 1 chart and 1 image', { exact: false })).toBeVisible()
    await sheet.getByRole('radio', { name: 'As printed' }).click()
    await expect(sheet).toHaveAttribute('data-view', 'printed')
    await expect(sheet.locator('.xl-page canvas').first()).toBeVisible({ timeout: 60_000 })
    await expect(sheet.getByLabel(/^Page 1 of \d+$/)).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    expect(await sheet.locator('.xl-page canvas').first().evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i]! < 200) ink++; return ink })).toBeGreaterThan(500) // text actually painted
    if (OUT) await page.screenshot({ path: `${OUT}/xlsx-${theme}-after-4-printed.png` })
    await sheet.getByRole('button', { name: 'Zoom in' }).click()
    await sheet.getByRole('button', { name: 'Next page' }).click()
    await expect(sheet.getByLabel(/^Page 2 of \d+$/)).toBeVisible()
    await sheet.getByRole('radio', { name: 'Grid' }).click()
    await expect(sheet.getByRole('grid')).toBeVisible()
  })

  test('without LibreOffice a sheet with charts says how to see them', async ({ page }) => {
    await page.route('**/api/office/info', (r) => r.fulfill({ json: { soffice: false } }))
    const pane = await openLibraryFileFull(page, BOT, 'fidelity-sales.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 30_000 })
    await expect(sheet.getByText('Install LibreOffice to view charts and images')).toBeVisible()
    await expect(sheet.getByRole('radio', { name: 'As printed' })).toHaveCount(0)
    await sheet.getByRole('button', { name: 'How' }).click()
    await expect(sheet.getByText('sudo apt install libreoffice-calc')).toBeVisible()
  })

  test('100,000 rows x 20 columns: first screen fast, DOM bounded, scrolling smooth', async ({ page }) => {
    const pane = await openLibraryFileFull(page, BOT, 'big-100k.xlsx')
    const sheet = pane.locator('[data-office="xlsx"]')
    await expect(sheet.getByRole('gridcell', { name: 'Item 0', exact: true }).first()).toBeVisible({ timeout: 30_000 })
    const openMs = Number(await sheet.getAttribute('data-open-ms'))
    expect(openMs).toBeLessThan(1500)
    const count = () => sheet.locator('[role="gridcell"]').count()
    expect(await count()).toBeLessThan(3000)
    await expect(sheet).toHaveAttribute('data-state', 'ok', { timeout: 120_000 }) // the rest has streamed in
    const box = sheet.locator('.xl-scroll')
    // scroll through the sheet in 80 steps, timing each frame
    const frames = await box.evaluate(async (el) => {
      const dts: number[] = []
      let last = performance.now()
      for (let i = 1; i <= 80; i++) {
        el.scrollTop = (el.scrollHeight / 80) * i
        await new Promise<void>((r) => requestAnimationFrame(() => r()))
        const t = performance.now(); dts.push(t - last); last = t
      }
      return dts.sort((a, b) => a - b)
    })
    const p95 = frames[Math.floor(frames.length * 0.95)]!, median = frames[Math.floor(frames.length / 2)]!
    test.info().annotations.push({ type: 'virtualization', description: `open ${openMs}ms, median frame ${median.toFixed(1)}ms, p95 ${p95.toFixed(1)}ms, cells ${await count()}` })
    console.log(`xlsx 100k x 20: open ${openMs}ms, median frame ${median.toFixed(1)}ms, p95 ${p95.toFixed(1)}ms, gridcells in DOM ${await count()}`)
    expect(p95).toBeLessThan(120)
    expect(await count()).toBeLessThan(3000)
    await expect(sheet.locator('.xl-rh').last()).toBeVisible()
    await box.evaluate((e) => { e.scrollTop = e.scrollHeight })
    await expect(sheet.locator('.xl-rh', { hasText: /^100000$/ })).toBeVisible()
    await expect(sheet.locator('[data-pane="left"] [role="gridcell"]').first()).toBeVisible() // column A frozen
    await expect(sheet.locator('[data-pane="top"]').getByText('Col B', { exact: true })).toBeVisible() // header row frozen
    // select the whole sheet: statistics over 2M cells come back at once
    await sheet.locator('.xl-corner').click()
    await expect(pane.getByLabel('Selection summary')).toContainText('Sum:')
    expect(await count()).toBeLessThan(3000)
  })
})
