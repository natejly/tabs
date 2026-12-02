import { expect, test } from '../fixtures'
import { openLibraryFile, openLibraryTab } from '../library'

type Env = { url: string; token: string }
const api = (env: Env) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
type FileRow = { id: string; name: string; version: number }
const bot01 = async (call: ReturnType<typeof api>) => ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
const listFiles = async (call: ReturnType<typeof api>) => (await call('GET', `/api/files?agentId=${await bot01(call)}`)) as FileRow[]
const statusOf = (pane: import('@playwright/test').Locator) => pane.getByRole('status').filter({ hasText: /Unsaved|Saved|Saving/ })

/** Close the open tabs (files, Library): a small window shows the Stage over the chat, and the next openLibraryTab needs the chat. */
const closeFileTabs = async (page: import('@playwright/test').Page) => {
  const x = page.locator('.top-rail .bs-tab.on .bs-x')
  for (let i = 0; i < 6 && (await x.count()) > 0; i++) { await x.first().click(); await page.waitForTimeout(150) }
}

const TRICKY = [
  '---', 'title: Tricky', 'tags: [a, b]', '---', '',
  '# Heading', '',
  'A paragraph with a footnote.[^1] And  two  spaces and a trailing backslash\\', 'next line.', '',
  '<div class="x">', '  <b>raw html block</b>', '</div>', '',
  '| a | b |', '|---|:-:|', '| 1 | 2 |', '| `x` | **y** |', '',
  '* one', '    * nested', '        * deeper', '* two', '',
  '1) ordered', '2) paren', '',
  '[^1]: The note.', '',
].join('\n')

test('edit in place: type a heading and a to-do from the slash menu, tick it, save, and the file has exactly that markdown', async ({ page, env }) => {
  const call = api(env)
  const before = new Set((await listFiles(call)).map((f) => f.id))
  await openLibraryTab(page, 'Bot 01')
  await page.getByRole('button', { name: 'New note' }).first().click()
  await page.getByRole('textbox', { name: /^Rename / }).press('Enter') // the new note is named in place first; keep the suggested name
  const pane = page.locator('.stage-item[data-kind="file"]:not(.kept)')
  await expect(pane).toBeVisible()
  const ed = pane.locator('.ip-pm')
  await expect(ed).toBeVisible()
  await expect(pane.getByRole('radio', { name: 'Edit in place' })).toBeChecked()
  await expect(ed).toBeFocused() // a just-created note opens with the caret in it
  await page.keyboard.type('# Title')
  await page.keyboard.press('Enter')
  await expect(ed.locator('h1')).toHaveText('Title')
  await page.keyboard.type('/todo')
  await expect(page.getByRole('listbox', { name: 'Insert a block' }).getByRole('option').first()).toContainText('To-do list')
  await page.keyboard.press('Enter')
  await expect(ed.locator('ul[data-type="taskList"]')).toBeVisible()
  await page.keyboard.type('item')
  await ed.locator('ul[data-type="taskList"] input[type="checkbox"]').click()
  await expect(ed.locator('li[data-checked="true"]')).toHaveCount(1)
  await expect(statusOf(pane)).toHaveText('Unsaved')
  await page.keyboard.press('Meta+s')
  await expect(statusOf(pane)).toContainText('Saved')
  const f = (await listFiles(call)).find((x) => !before.has(x.id))!
  expect(f, 'the new note exists').toBeTruthy()
  await expect.poll(async () => (await call('GET', `/api/files/${f.id}`)).text).toBe('# Title\n\n- [x] item\n')
  await closeFileTabs(page)
})

test('edit in place: opening and saving a tricky document without typing never marks it unsaved or changes a byte', async ({ page, env }) => {
  const call = api(env)
  const botId = await bot01(call)
  const docs = { 'ip-tricky.md': TRICKY, 'ip-crlf.md': '# Win\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\n- x\r\n  - y\r\n' }
  for (const [name, text] of Object.entries(docs)) await call('POST', '/api/files', { agentId: botId, name, text })
  for (const [name, text] of Object.entries(docs)) {
    const row = (await listFiles(call)).find((f) => f.name === name)!
    const pane = await openLibraryFile(page, 'Bot 01', name)
    await pane.getByRole('radio', { name: 'Edit in place' }).click()
    await expect(pane.locator('.ip-pm')).toBeVisible()
    await page.evaluate(() => {
      const w = window as any
      w.__seen = []
      new MutationObserver(() => { for (const s of document.querySelectorAll('.vh-status')) w.__seen.push(s.textContent) }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })
    await pane.locator('.ip-pm').click({ position: { x: 4, y: 4 } }) // focus without typing
    await page.keyboard.press('Meta+s')
    await page.waitForTimeout(700)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(700)
    const seen = (await page.evaluate(() => (window as any).__seen)) as string[]
    expect(seen.filter((s) => /Unsaved|Saving/.test(s)), `${name}: status never left Saved`).toEqual([])
    await expect(statusOf(pane)).not.toHaveText('Unsaved')
    const now = await call('GET', `/api/files/${row.id}`)
    expect(now.text, `${name}: text byte-identical`).toBe(text)
    expect(now.version, `${name}: no new version`).toBe(row.version)
    await closeFileTabs(page)
    const again = await call('GET', `/api/files/${row.id}`)
    expect(again.version).toBe(row.version)
    expect(again.text).toBe(text)
  }
})

test('edit in place: the Editor mode switch moves between Edit in place and Source and keeps the text', async ({ page, env }) => {
  const call = api(env)
  const botId = await bot01(call)
  await call('POST', '/api/files', { agentId: botId, name: 'ip-switch.md', text: '# Switch\n\nSome **bold** text.\n\n- [ ] todo\n' })
  const row = (await listFiles(call)).find((f) => f.name === 'ip-switch.md')!
  const pane = await openLibraryFile(page, 'Bot 01', 'ip-switch.md')
  await pane.getByRole('radio', { name: 'Edit in place' }).click()
  const mode = pane.getByRole('radiogroup', { name: 'View or edit' })
  await expect(mode.getByRole('radio', { name: 'Edit in place' })).toBeChecked()
  await expect(pane.locator('.ip-pm h1')).toHaveText('Switch')
  await mode.getByRole('radio', { name: 'Source' }).click()
  const src = page.getByLabel('Edit ip-switch.md')
  await expect(src).toContainText('# Switch')
  await expect(src).toContainText('Some **bold** text.')
  await expect(src).toContainText('- [ ] todo')
  await expect(pane.locator('.ip-pm')).toHaveCount(0)
  await mode.getByRole('radio', { name: 'Edit in place' }).click()
  await expect(pane.locator('.ip-pm strong')).toHaveText('bold')
  await expect(pane.locator('.ip-pm li[data-checked="false"]')).toHaveCount(1)
  const now = await call('GET', `/api/files/${row.id}`)
  expect(now.text).toBe('# Switch\n\nSome **bold** text.\n\n- [ ] todo\n')
  expect(now.version).toBe(row.version)
  await closeFileTabs(page)
})

test('edit in place: slash blocks work inside a list item, and a table cell stays one paragraph', async ({ page, env }) => {
  const call = api(env)
  const botId = await bot01(call)
  await call('POST', '/api/files', { agentId: botId, name: 'ip-gaps.md', text: '- item\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' })
  const row = (await listFiles(call)).find((f) => f.name === 'ip-gaps.md')!
  const pane = await openLibraryFile(page, 'Bot 01', 'ip-gaps.md')
  await pane.getByRole('radio', { name: 'Edit in place' }).click()
  const ed = pane.locator('.ip-pm')
  await expect(ed.locator('li')).toHaveCount(1)
  await ed.locator('li').getByText('item').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter') // a new empty item
  await page.keyboard.type('/quote')
  await page.keyboard.press('Enter')
  await expect(ed.locator('blockquote')).toHaveCount(1)
  await expect(ed.locator('li')).toHaveCount(1) // the empty item became the quote
  await page.keyboard.type('hello')
  await ed.locator('td').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' - [ ] kept /todo')
  await expect(page.getByRole('listbox', { name: 'Insert a block' })).toHaveCount(0) // no block menu in a cell
  await expect(ed.locator('td ul, td li, td input')).toHaveCount(0)
  await expect(ed.locator('td').first()).toContainText('kept /todo')
  await page.keyboard.press('Meta+s')
  await expect(statusOf(pane)).toContainText('Saved')
  const text = (await call('GET', `/api/files/${row.id}`)).text as string
  expect(text).toContain('- item\n\n> hello\n\n| a')
  expect(text).toMatch(/\| 1 .*kept \/todo +\| 2 +\|/)
  await closeFileTabs(page)
})

test('edit in place: Cmd+Z after the file reloads from outside does not bring the old text back', async ({ page, env }) => {
  const call = api(env)
  const botId = await bot01(call)
  await call('POST', '/api/files', { agentId: botId, name: 'ip-undo.md', text: '# One\n\ntext\n' })
  const row = (await listFiles(call)).find((f) => f.name === 'ip-undo.md')!
  const pane = await openLibraryFile(page, 'Bot 01', 'ip-undo.md')
  await pane.getByRole('radio', { name: 'Edit in place' }).click()
  const ed = pane.locator('.ip-pm')
  await ed.getByText('text', { exact: true }).click()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await page.keyboard.press('Meta+s')
  await expect(statusOf(pane)).toContainText('Saved')
  const cur = await call('GET', `/api/files/${row.id}`)
  expect(cur.text).toBe('# One\n\ntext!\n')
  await page.waitForTimeout(3300) // past the typing window: a newer version then reloads quietly instead of raising the conflict bar
  await call('PUT', `/api/files/${row.id}`, { baseVersion: cur.version, text: '# Two\n\nother\n' })
  await expect(ed.locator('h1')).toHaveText('Two', { timeout: 10_000 })
  await ed.getByText('other', { exact: true }).click()
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForTimeout(800)
  await expect(ed.locator('h1')).toHaveText('Two')
  await expect(statusOf(pane)).not.toHaveText('Unsaved')
  expect((await call('GET', `/api/files/${row.id}`)).text).toBe('# Two\n\nother\n')
  await closeFileTabs(page)
})

test('edit in place: one View | Edit in place | Source control, a flipped slash menu stays on screen, quiet code language', async ({ page, env }) => {
  const call = api(env)
  const bot = (await call('GET', '/api/agents') as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  await call('POST', '/api/files', { agentId: bot.id, path: 'polish.md', text: '# Polish\n\n```ts\nconst a = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nlast\n' })
  const pane = await openLibraryFile(page, 'Bot 01', 'polish.md')
  const mode = pane.getByRole('radiogroup', { name: 'View or edit' })
  await expect(mode.getByRole('radio')).toHaveText(['View', 'Edit in place', 'Source'])
  await expect(pane.getByRole('radiogroup')).toHaveCount(1)
  await mode.getByRole('radio', { name: 'Edit in place' }).click()
  const ed = pane.locator('.ip-pm')
  await expect(ed).toBeVisible()
  await page.screenshot({ path: `/tmp/claude-1001/md-inplace/polish-header-${test.info().project.name}.png` })
  // the language label is small until hovered
  await expect(pane.locator('.ip-lang')).toHaveCSS('opacity', /0\.7/)
  // a slash menu near the bottom opens upward and stays inside the window
  await ed.getByText('last').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  const list = page.locator('.ip-slash')
  await expect(list).toBeVisible()
  const box = (await list.boundingBox())!
  const vh = await page.evaluate(() => window.innerHeight)
  await page.screenshot({ path: `/tmp/claude-1001/md-inplace/polish-slash-${test.info().project.name}.png` })
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(vh)
  await page.keyboard.press('Escape')
  // the table toolbar sits above the table
  await ed.locator('td').first().click()
  const bar = page.getByRole('toolbar', { name: 'Table' })
  await expect(bar).toBeVisible()
  await page.screenshot({ path: `/tmp/claude-1001/md-inplace/polish-table-${test.info().project.name}.png` })
  // beside the table: it covers neither the code block above nor the text below
  const t = (await ed.locator('table').boundingBox())!, b = (await bar.boundingBox())!
  const hit = (o: { x: number; y: number; width: number; height: number }) => b.x < o.x + o.width && b.x + b.width > o.x && b.y < o.y + o.height && b.y + b.height > o.y
  expect(hit((await ed.locator('.ip-code').boundingBox())!)).toBe(false)
  expect(b.x).toBeGreaterThanOrEqual(t.x + t.width - 1) // right of the table: the text below it is not covered
})
