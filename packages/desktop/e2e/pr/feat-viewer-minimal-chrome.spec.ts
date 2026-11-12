import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { docx, pdf, png, pptx, xlsx } from '../../../server/src/uploads/fixtures/make-fixtures'
import { openViewerMenu } from '../viewerMenu'

// Viewers in a side-pane tab draw no title or close (the tab has both), one thin right-aligned row of controls, and let the page fill the pane.
const GUTTER = 24 // 4px page gutter on each side, plus a scrollbar
const LONG = 'vm-Quarterly-Financial-Reconciliation-and-Audit-Assistant-Report-North-West-2026.pdf'

type Env = { url: string; token: string }
const seed = async (env: Env) => {
  const h = { authorization: `Bearer ${env.token}` }
  const bot = ((await (await fetch(`${env.url}/api/agents`, { headers: h })).json()) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  const up = async (name: string, bytes: Buffer) => {
    const f = new FormData(); f.set('agentId', bot.id); f.set('file', new File([new Uint8Array(bytes)], name))
    expect((await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })).ok).toBe(true)
  }
  await up('vm-report.pdf', pdf(Array.from({ length: 12 }, (_, i) => `Page ${i + 1} text`)))
  await up(LONG, pdf(['long name']))
  await up('vm-memo.docx', docx())
  await up('vm-deck.pptx', pptx())
  await up('vm-book.xlsx', xlsx(20))
  await up('vm-pic.png', png())
  await up('vm-notes.md', Buffer.from('# Notes\n\nA line of text.\n')) // the markdown test edits this one, never the seeded notes.md that later specs read
}
const openBeside = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  const row = tree.getByRole('button', { name: name === LONG ? /^vm-Quarterly/ : name, exact: name !== LONG })
  await page.waitForTimeout(400)
  if (!(await row.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open side by side' }).click()
  await page.locator('.side-panel').waitFor()
}
const paneWidth = async (page: Page, k: 'Home' | 'End') => {
  await page.getByRole('complementary', { name: 'Bot panel' }).getByRole('separator', { name: 'Resize Bot panel' }).focus()
  await page.keyboard.press(k); await page.waitForTimeout(500)
}
const thin = async (head: Locator) => expect((await head.boundingBox())!.height).toBeLessThanOrEqual(44)
const xs = async (...l: Locator[]) => Promise.all(l.map(async (x) => (await x.boundingBox())!.x))
const closeTab = (page: Page) => page.locator('.panel-tab.on .panel-tab-x').click()

test.beforeEach(async ({ page, env, size }) => {
  test.skip(size.width < 1200, 'the pane splitter is hidden in the small window')
  await seed(env)
  await page.reload(); await page.locator('.rail').waitFor()
})

test('PDF in a tab: no title or close, one row at the minimum pane width, find collapses, page counter is right', async ({ page }) => {
  const panel = page.locator('.side-panel')
  const head = panel.locator('.viewer-head')
  await openBeside(page, 'vm-report.pdf')
  await paneWidth(page, 'End')
  await expect(panel.locator('canvas').first()).toBeVisible()
  await expect(panel.locator('.pdf-bar')).toHaveCount(0)
  await expect(head.locator('strong')).toHaveCount(0) // the tab shows the name
  await expect(head.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0) // and its own ×
  await expect(page.locator('.panel-tab.on')).toContainText('vm-report.pdf')
  await expect(page.locator('.panel-tab.on [role=tab]')).toHaveAttribute('title', 'vm-report.pdf')
  for (const n of ['Previous page', 'Next page', 'Zoom', 'Find in document', 'Viewer options', 'Pop out']) await expect(head.getByLabel(n, { exact: true })).toBeVisible()
  await thin(head)
  expect(await head.evaluate((e) => getComputedStyle(e).borderBottomWidth)).toBe('0px')
  // one order: type controls, pop out, ⋯
  const [next, zoom, pop, more] = await xs(head.getByLabel('Next page'), head.getByLabel('Zoom'), head.getByLabel('Pop out'), head.getByLabel('Viewer options'))
  expect(next! < zoom! && zoom! < pop! && pop! < more!).toBe(true)
  // the page counter follows the page at the top
  await expect(head.getByLabel('Page 1 of 12')).toBeVisible()
  const fit = await panel.evaluate((p) => {
    const pages = p.querySelector('.pdf-pages') as HTMLElement
    const pg = p.querySelector('.pdf-page') as HTMLElement
    return { pane: pages.clientWidth, page: pg.getBoundingClientRect().width, gutter: parseFloat(getComputedStyle(pages).paddingLeft) }
  })
  expect(fit.gutter).toBeLessThanOrEqual(4)
  expect(fit.pane - fit.page).toBeLessThanOrEqual(GUTTER)
  await head.getByLabel('Next page').click()
  await expect(head.getByLabel('Page 2 of 12')).toBeVisible()
  await head.getByLabel('Zoom').selectOption('1')
  await expect.poll(() => panel.locator('.pdf-page').first().evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(612)
  await head.getByLabel('Zoom').selectOption('fit')
  // find: an icon until used
  await head.getByRole('button', { name: 'Find in document' }).click()
  await expect(head.getByRole('searchbox', { name: 'Find in document' })).toBeFocused()
  await page.keyboard.type('Page 3'); await page.keyboard.press('Enter')
  await expect(head.getByText(/1\/1 pages/)).toBeVisible()
  await head.getByRole('searchbox').fill('')
  await panel.locator('.pdf-pages').click() // blur with nothing typed collapses it
  await expect(head.getByRole('button', { name: 'Find in document' })).toBeVisible()
  // the minimum pane width still fits one row
  await paneWidth(page, 'Home')
  await thin(head)
  expect(await head.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  // overflow menu by keyboard: open, Escape returns focus
  const more2 = head.getByRole('button', { name: 'Viewer options' })
  await more2.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Download', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(more2).toBeFocused()
  await closeTab(page)
  await expect(panel.locator('.pdf-view')).toHaveCount(0)
})

test('long filenames truncate in the tab and stay discoverable', async ({ page }) => {
  await openBeside(page, LONG)
  const tab = page.locator('.panel-tab.on [role=tab]')
  await expect(tab).toHaveAttribute('title', LONG)
  const t = tab.locator('.truncate')
  expect(await t.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  expect((await page.locator('.panel-tab.on').boundingBox())!.height).toBeLessThanOrEqual(40) // one line, not wrapped
})

test('docx, slides and image: the controls float over the corner, the page starts at the top', async ({ page }) => {
  const panel = page.locator('.side-panel')
  const head = panel.locator('.viewer-head')
  for (const [name, sel] of [['vm-memo.docx', '.docx-scroll'], ['vm-deck.pptx', '.slides-list'], ['vm-pic.png', '.image-view']] as const) {
    await openBeside(page, name)
    await expect(panel.locator(sel)).toBeVisible({ timeout: 20_000 }) // the first docx/pptx render pulls a lazy chunk and parses the file; 7 s is not enough on a busy machine
    await expect(head).toHaveClass(/float/)
    const top = await panel.evaluate((p, s) => (p.querySelector(s) as HTMLElement).getBoundingClientRect().top - p.getBoundingClientRect().top, sel)
    expect(top, `${name}: content starts at the pane top`).toBeLessThanOrEqual(2)
    await expect(head).toHaveCSS('opacity', '0')
    await panel.hover()
    await expect(head).toHaveCSS('opacity', '1')
    await page.mouse.move(2, 2)
    await expect(head).toHaveCSS('opacity', '0')
    await head.getByRole('button', { name: 'Viewer options' }).focus() // keyboard: shown on focus
    await expect(head).toHaveCSS('opacity', '1')
    const [pop, more] = await xs(head.getByLabel('Pop out'), head.getByLabel('Viewer options'))
    expect(pop! < more!).toBe(true)
    await closeTab(page)
  }
  // sheets keep the thin row: floating would cover the first cells
  await openBeside(page, 'vm-book.xlsx')
  await expect(panel.locator('.sheet-view')).toBeVisible()
  await expect(head).not.toHaveClass(/float/)
  await thin(head)
  await closeTab(page)
})

test('markdown in a tab: state, pop out, ⋯ in one row; the Library doc view has a single ⋯ menu', async ({ page }) => {
  const panel = page.locator('.side-panel')
  const head = panel.locator('.viewer-head')
  await openBeside(page, 'vm-notes.md')
  await paneWidth(page, 'End')
  await expect(panel.locator('.viewer-doc')).toBeVisible()
  await thin(head)
  await expect(head.locator('strong, .viewer-title')).toHaveCount(0)
  await openViewerMenu(panel)
  for (const m of ['Live preview', 'Side by side', 'History']) await expect(page.getByRole('menuitem', { name: m, exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Side by side', exact: true }).click()
  await panel.getByLabel('Edit vm-notes.md').click()
  await page.keyboard.type('X')
  await expect(head.getByRole('status')).toContainText(/Unsaved|Saving|Saved/)
  const [st, pop, more] = await xs(head.getByRole('status'), head.getByLabel('Pop out'), head.getByLabel('Viewer options'))
  expect(st! < pop! && pop! < more!).toBe(true) // state, pop out, ⋯
  await head.getByRole('button', { name: 'Done' }).click()
  await closeTab(page)

  // Library doc view (no tab strip entry): title stays, one menu holds viewer and file actions
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await pane.getByRole('tab', { name: 'Library' }).click()
  await pane.getByRole('button', { name: 'vm-notes.md', exact: true }).click()
  await expect(pane.locator('.viewer-head strong, .viewer-head .viewer-title').first()).toContainText('vm-notes.md')
  await expect(pane.getByRole('button', { name: 'Viewer options' })).toHaveCount(0)
  await expect(pane.locator('.viewer-doc')).toBeVisible() // the viewer registers its items with the file menu once the file has loaded; before that the menu is the plain file menu
  const menu = pane.getByRole('button', { name: /^More for vm-notes\.md/ })
  await expect(menu).toHaveCount(1)
  await menu.click()
  const items = (await page.getByRole('menuitem').allInnerTexts()).map((t) => t.trim())
  for (const m of ['Live preview', 'Side by side', 'History', 'Rename', 'Download']) expect(items.filter((i) => i === m), m).toHaveLength(1)
  expect(items).not.toContain('Version history')
  await page.keyboard.press('Escape')
  await pane.getByRole('button', { name: 'Back to Files' }).click() // the Library keeps its open file for the worker's later specs
})

test('fullscreen and pop-out windows keep the title (and Close / Dock)', async ({ page, env }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  await tree.getByRole('button', { name: 'Bot 01' }).click()
  await tree.getByRole('button', { name: 'notes.md', exact: true }).click()
  const full = page.locator('.fullview')
  await full.waitFor()
  await expect(full.locator('.viewer-head .viewer-title')).toContainText('notes.md')
  await expect(full.locator('.fullview-bar').getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  const more = full.getByRole('button', { name: 'Viewer options' })
  await more.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'History', exact: true })).toBeVisible()
  await page.keyboard.press('Escape') // closes the menu first, not the viewer
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(full).toBeVisible()
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(full).toHaveCount(0)

  // the pop-out window: title row with Dock (a window has no Close of its own)
  await openBeside(page, 'vm-report.pdf')
  const opened = env.app.waitForEvent('window')
  await page.locator('.side-panel').getByRole('button', { name: 'Pop out', exact: true }).click()
  const pop = await opened
  await pop.locator('.popout').waitFor()
  expect(pop.url()).toContain('#/pop/')
  const head = pop.locator('.viewer-head')
  await expect(head.locator('.viewer-title')).toContainText('vm-report.pdf')
  await expect(head.getByRole('button', { name: 'Dock', exact: true })).toBeVisible()
  await expect(head.getByRole('button', { name: 'Viewer options' })).toBeVisible()
  await thin(head)
  await head.getByRole('button', { name: 'Dock', exact: true }).click()
  await expect.poll(() => pop.isClosed()).toBe(true)
  await closeTab(page).catch(() => {})
})
