import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { docx, pdf, png } from '../../../server/src/uploads/fixtures/make-fixtures'

// Viewers in the side pane draw one thin header row and let the page fill the pane. Rare actions live in one overflow menu.
const GUTTER = 24 // 4px page gutter on each side, plus a scrollbar

test('side pane viewers: one thin row, content fills the pane, overflow menu and close work by keyboard', async ({ page, env, size }) => {
  test.skip(size.width < 1200, 'the pane splitter is hidden in the small window')
  const h = { authorization: `Bearer ${env.token}` }
  const bot = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  const up = async (name: string, bytes: Buffer) => {
    const f = new FormData(); f.set('agentId', bot.id); f.set('file', new File([new Uint8Array(bytes)], name))
    expect((await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })).ok).toBe(true)
  }
  await up('vm-report.pdf', pdf(Array.from({ length: 12 }, (_, i) => `Page ${i + 1} text`)))
  await up('vm-memo.docx', docx())
  await up('vm-pic.png', png())
  await page.reload(); await page.locator('.rail').waitFor()

  const openBeside = async (name: string) => {
    await page.getByRole('button', { name: 'Files', exact: true }).click()
    const tree = page.getByRole('navigation', { name: 'All files' })
    const row = tree.getByRole('button', { name, exact: true })
    await page.waitForTimeout(400)
    if (!(await row.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Open side by side' }).click()
    await page.locator('.side-panel').waitFor()
  }
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  const panel = page.locator('.side-panel')
  const width = async (k: 'Home' | 'End') => { await pane.getByRole('separator', { name: 'Resize Bot panel' }).focus(); await page.keyboard.press(k); await page.waitForTimeout(500) }
  const head = panel.locator('.viewer-head')
  const oneRow = async () => expect((await head.boundingBox())!.height).toBeLessThanOrEqual(44)

  // PDF: controls share the header row; no separate bar, no rule under the header
  await openBeside('vm-report.pdf')
  await width('End')
  await expect(panel.locator('canvas').first()).toBeVisible()
  await expect(panel.locator('.pdf-bar')).toHaveCount(0)
  for (const n of ['Previous page', 'Next page', 'Zoom', 'Find in document', 'Close', 'Viewer options']) await expect(head.getByLabel(n, { exact: true })).toBeVisible()
  await expect(head.locator('strong')).toHaveText('vm-report.pdf')
  await oneRow()
  expect(await head.evaluate((e) => getComputedStyle(e).borderBottomWidth)).toBe('0px')
  const fit = await panel.evaluate((p) => {
    const pages = p.querySelector('.pdf-pages') as HTMLElement
    const pg = p.querySelector('.pdf-page') as HTMLElement
    return { pane: pages.clientWidth, page: pg.getBoundingClientRect().width, gutter: parseFloat(getComputedStyle(pages).paddingLeft) }
  })
  expect(fit.gutter).toBeLessThanOrEqual(4)
  expect(fit.pane - fit.page).toBeLessThanOrEqual(GUTTER)
  await head.getByLabel('Zoom').selectOption('1')
  await expect.poll(() => panel.locator('.pdf-page').first().evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(612)
  await head.getByLabel('Zoom').selectOption('fit')
  await head.getByLabel('Next page').click()
  await expect(head.getByLabel(/^Page \d+ of 12$/)).toBeVisible()
  // narrow pane: the header never overflows sideways
  await width('Home')
  expect(await head.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  // overflow menu by keyboard: open, arrow, Escape returns focus to the trigger
  const more = head.getByRole('button', { name: 'Viewer options' })
  await more.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Download', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(more).toBeFocused()
  // Close
  await head.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(panel.locator('.pdf-view')).toHaveCount(0) // the tab closed

  // DOCX: the page is not a framed card
  await openBeside('vm-memo.docx')
  await expect(panel.locator('.docx-page h1')).toBeVisible()
  const d = await panel.evaluate((p) => {
    const sc = p.querySelector('.docx-scroll') as HTMLElement
    const pg = p.querySelector('.docx-page') as HTMLElement
    const cs = getComputedStyle(pg)
    return { border: cs.borderTopWidth, radius: cs.borderTopLeftRadius, pad: getComputedStyle(sc).paddingLeft, gap: sc.clientWidth - pg.getBoundingClientRect().width }
  })
  expect(d).toMatchObject({ border: '0px', radius: '0px', pad: '0px' })
  expect(d.gap).toBeLessThanOrEqual(GUTTER)
  await oneRow()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  // Image: no inset frame
  await openBeside('vm-pic.png')
  await expect(panel.locator('.image-view img')).toBeVisible()
  expect(await panel.locator('.image-view').evaluate((e) => getComputedStyle(e).paddingLeft)).toBe('0px')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()

  // Markdown: view switch + History in the menu (keyboard), edit state in the header row
  await openBeside('notes.md')
  await width('End')
  await expect(panel.locator('.viewer-doc')).toBeVisible()
  await oneRow()
  await expect(head.getByRole('button', { name: 'History' })).toHaveCount(0)
  await openBeside_menu(page, head)
  for (const m of ['Live preview', 'Side by side', 'History']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Side by side', exact: true }).click()
  const editor = panel.getByLabel('Edit notes.md')
  await editor.click()
  await page.keyboard.type('X')
  await expect(head.getByRole('status')).toContainText(/Unsaved|Saving|Saved/) // save state is in the one row
  await expect(head.getByRole('button', { name: 'Done' })).toBeVisible()
  expect((await panel.locator('.editor-bar').count())).toBe(0)
  await head.getByRole('button', { name: 'Done' }).click()
})

const openBeside_menu = async (page: Page, head: import('@playwright/test').Locator) => {
  const b = head.getByRole('button', { name: 'Viewer options' })
  await b.focus(); await page.keyboard.press('Enter')
}

test('fullscreen viewer: Escape closes the open overflow menu first, not the viewer', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const full = page.locator('.fullview')
  await full.waitFor()
  const more = full.getByRole('button', { name: 'Viewer options' })
  await more.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'History', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(full).toBeVisible()
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(full).toHaveCount(0)
})
