import { mkdirSync } from 'node:fs'
import { deleteBotsItCreates, expect, test } from '../fixtures'
import { openLibraryTab } from '../library'
import { docx, pptx, xlsx } from '../../../server/src/uploads/fixtures/make-fixtures'

deleteBotsItCreates()

const SHOTS = process.env.LIBRARY_VIEW_SHOTS // set by the author to save screenshots of both layouts

// Library layouts: Canvas (equal-height cards) and List (folders and files); the choice sticks; the .doc without a thumbnail shows the type icon.
test('library toggles between Canvas and List, and List walks folders and opens files', async ({ page, env }, info) => {
  test.skip(info.project.name.startsWith('small'), 'the Library and the chat share the screen only in the large window; the small one shows the Stage over the chat') // library.ts helpers assume the composer is visible
  const h = { authorization: `Bearer ${env.token}` }
  const bot = await (await fetch(`${env.url}/api/agents`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'View Bot' }) })).json() as { id: string }
  const upload = async (name: string, bytes: Buffer) => {
    const f = new FormData()
    f.set('agentId', bot.id)
    f.set('file', new File([new Uint8Array(bytes)], name))
    const r = await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })
    expect(r.ok, `${name}: ${r.status}`).toBe(true)
    return (await r.json() as { id: string }).id
  }
  const create = async (path: string, text: string) => {
    const r = await fetch(`${env.url}/api/files`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: bot.id, path, text }) })
    expect(r.ok, `${path}: ${r.status}`).toBe(true)
  }
  await upload('view-deck.pptx', pptx())
  await upload('view-report.docx', docx({
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Quarterly report</w:t></w:r></w:p><w:p><w:r><w:t>Offsite plan for October. Body text that should be readable on the card.</w:t></w:r></w:p></w:body></w:document>',
  }))
  await upload('view-sales.xlsx', xlsx(6))
  const oldDoc = await upload('view-old.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))
  await create('view-top.md', '# Top note\n\nAt the top level.\n')
  await create('plans/view-inside.md', '# Inside\n\nA note inside the plans folder.\n')
  await create('plans/2026/view-deep.md', '# Deep\n')
  // A legacy .doc with no LibreOffice has no thumbnail: the server answers 404 for it. Answered in-page, because a Playwright route is opaque to the file:// renderer.
  await page.addInitScript((id) => {
    const real = window.fetch.bind(window)
    window.fetch = (u, init) => String(u).includes(`/api/thumb/file/${id}`) ? Promise.resolve(new Response('No thumbnail', { status: 404 })) : real(u, init)
  }, oldDoc)
  await page.reload()
  await page.locator('.rail').waitFor()

  const pane = await openLibraryTab(page, 'View Bot')
  const shot = async (name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await pane.page().waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name}.png` }) } }

  // Canvas is the default: cards only, every one the same height, the .doc with its type icon.
  await expect(pane.locator('.lib-grid')).toBeVisible()
  await expect(pane.locator('.lib-lrows')).toHaveCount(0)
  await expect(pane.locator('.lib-folders-tree')).toHaveCount(0)
  await expect(pane.getByRole('radio', { name: 'Canvas' })).toBeChecked()
  const cards = pane.locator('.lib-card')
  await expect(cards).toHaveCount(7) // every file, whatever its folder
  await expect(pane.locator('.lib-card', { hasText: 'view-old.doc' }).locator('.lib-fallback')).toBeVisible()
  const heights = await cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10))
  expect(new Set(heights).size, `card heights ${heights}`).toBe(1)
  await shot('canvas')

  // List: folders first, one row each; the choice survives a reload.
  await pane.getByRole('radio', { name: 'List' }).click()
  await expect(pane.locator('.lib-grid')).toHaveCount(0)
  const rows = pane.locator('.lib-lrow')
  await expect(rows.first()).toContainText('plans')
  await expect(rows.first()).toContainText('Folder')
  await expect(rows.first()).toContainText('2 items')
  await shot('list')
  await page.reload()
  await page.locator('.rail').waitFor()
  const again = await openLibraryTab(page, 'View Bot')
  await expect(again.getByRole('radio', { name: 'List' })).toBeChecked()
  await expect(again.locator('.lib-lrows')).toBeVisible()

  // Click a folder to go in; the breadcrumb leads back.
  await again.locator('.lib-lmain', { hasText: 'plans' }).click()
  await expect(again.getByRole('navigation', { name: 'Folder path' })).toContainText('plans')
  await expect(again.locator('.lib-lrow').first()).toContainText('2026')
  await expect(again.locator('.lib-lmain', { hasText: 'view-inside.md' })).toBeVisible()
  await expect(again.locator('.lib-lmain', { hasText: 'view-top.md' })).toHaveCount(0)

  // Arrow keys move the selection; Space is Quick Look; Escape closes it.
  const first = again.locator('.lib-lmain').first()
  await first.focus()
  await page.keyboard.press('ArrowDown')
  await expect(again.locator('.lib-lmain').nth(1)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.locator('.ql-paper, .ql-none, .ql')).not.toHaveCount(0)
  await page.keyboard.press('Escape')

  // Double-click a file opens it beside the chat.
  await again.locator('.lib-lmain', { hasText: 'view-inside.md' }).dblclick()
  await expect(page.locator('.viewer-head').last()).toBeVisible()

  // Back in the Library, the breadcrumb returns to the top, and Canvas brings the cards back.
  const lib = await openLibraryTab(page, 'View Bot')
  await lib.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(lib.locator('.lib-lmain', { hasText: 'view-top.md' })).toBeVisible()
  await lib.getByRole('radio', { name: 'Canvas' }).click()
  await expect(lib.locator('.lib-grid')).toBeVisible()

  // Naming in place: New note takes a typed name (the extension stays), Esc takes a new note back, a taken name becomes "(2)".
  await lib.getByRole('radio', { name: 'List' }).click()
  const backToLibrary = async () => { // the Library tab is still there beside the note's tab
    await page.getByRole('tab', { name: 'Library', exact: true }).click()
    const r = page.getByRole('region', { name: 'Library files' })
    await expect(r.getByRole('radio', { name: 'List' })).toBeChecked()
    return r
  }
  const newNote = async (typed: string | null) => {
    const l = await backToLibrary()
    await l.getByRole('button', { name: 'New note' }).click()
    const box = l.getByRole('textbox', { name: /^Rename Untitled note/ })
    await expect(box).toBeFocused()
    expect(await box.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe('Untitled note') // the base name is selected, not ".md"
    if (typed === null) { await page.keyboard.press('Escape'); await expect(l.locator('.lib-lmain', { hasText: 'Untitled note' })).toHaveCount(0); return }
    await page.keyboard.type(typed)
    await page.keyboard.press('Enter')
  }
  await newNote(null)
  await newNote('Project plan')
  await expect(page.getByRole('tab', { name: /Project plan\.md/ })).toBeVisible()
  await newNote('Project plan')
  await expect(page.getByRole('tab', { name: /Project plan \(2\)\.md/ })).toBeVisible()

  // F2 renames the selected row; the open tab's title follows.
  const l2 = await backToLibrary()
  await l2.locator('.lib-lmain', { hasText: 'Project plan.md' }).focus()
  await page.keyboard.press('F2')
  await page.keyboard.type('Roadmap')
  await page.keyboard.press('Enter')
  await expect(l2.locator('.lib-lmain', { hasText: 'Roadmap.md' })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Roadmap\.md/ })).toBeVisible()

  // A folder renames in place too, and a new folder is named inline.
  await l2.locator('.lib-lmain', { hasText: 'plans' }).first().focus()
  await page.keyboard.press('F2')
  await page.keyboard.type('Strategy')
  await page.keyboard.press('Enter')
  await expect(l2.locator('.lib-lmain', { hasText: 'Strategy' })).toContainText('Folder')
  await l2.getByRole('button', { name: 'New folder' }).click()
  await expect(l2.getByRole('textbox', { name: 'New folder name' })).toBeFocused()
  await page.keyboard.type('Strategy')
  await page.keyboard.press('Enter')
  await expect(l2.locator('.lib-lmain', { hasText: 'Strategy (2)' })).toContainText('Folder')
})
