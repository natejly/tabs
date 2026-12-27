import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Locator } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

// File links in a coding session's replies, against the real file routes: the session is a row in the throwaway server's database and its folder a real git repo made here. Only the
// transcript's events are stubbed. Nothing here writes to the machine's clipboard: both ways to it are replaced. SHOT_DIR, when set, receives screenshots named by the project.
test.use({ keys: false })
const SHOTS = process.env.SHOT_DIR
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '../../../server')
const shot = async (page: any, name: string, info: any) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }) } }

const REPLY = `Greeting is in [greeting.ts](src/greeting.ts:90), and the rest of [the folder](src/) is as it was.

- the written guide: [guide.md](docs/guide.md:40), with [its title](docs/guide.md)
- the run's log: [big.log](logs/big.log:45000)
- a picture of the data: [blob.bin](data/blob.bin)
- the old one: [gone.ts](src/gone.ts:3), and [past the end](src/short.ts:900)
- [the docs](https://example.com/docs)`

let root = '', wt = ''
test.beforeEach(({}, info) => { info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) }) // the missing file, asked for on purpose
test.beforeEach(async ({ env }) => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'filelinks-'))); wt = join(root, 'wt')
  for (const d of ['src', 'docs', 'logs', 'data']) mkdirSync(join(wt, d), { recursive: true })
  execFileSync('git', ['-C', wt, 'init', '-q'], { stdio: 'ignore' })
  writeFileSync(join(wt, 'src', 'greeting.ts'), Array.from({ length: 160 }, (_, i) => `export const greeting${i + 1} = "hello ${i + 1}"`).join('\n') + '\n')
  writeFileSync(join(wt, 'src', 'short.ts'), 'export const a = 1\nexport const b = 2\n')
  writeFileSync(join(wt, 'docs', 'guide.md'), Array.from({ length: 80 }, (_, i) => (i ? `Paragraph ${i + 1}.` : '# The guide')).join('\n') + '\n')
  writeFileSync(join(wt, 'logs', 'big.log'), Array.from({ length: 60_000 }, (_, i) => `row ${i + 1} the tide at the harbour gate was measured again`).join('\n') + '\n')
  writeFileSync(join(wt, 'data', 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 254]))
  await env.app.evaluate(({ clipboard }) => {
    const g = globalThis as any
    g.copied = []; g.clipWas = clipboard.write
    ;(clipboard as any).write = async (items: any[]) => { for (const it of items) { const got: Record<string, string> = {}; for (const ty of it.types) { const v = await it.getType(ty); got[ty] = typeof v === 'string' ? v : await v.text() } g.copied.push(got) } }
  })
})
test.afterEach(async ({ env }) => {
  await env.app.evaluate(({ clipboard }) => { (clipboard as any).write = (globalThis as any).clipWas })
  rmSync(root, { recursive: true, force: true })
})
const copied = (env: any): Promise<Record<string, string>[]> => env.app.evaluate(() => (globalThis as any).copied)

/** Opens the session's tab; its reply holds the links. */
async function boot(page: any, env: any): Promise<Locator> {
  const id = `fl${Date.now()}`, now = Date.now()
  const db = new (createRequire(join(serverDir, 'package.json'))('better-sqlite3'))(join(env.root, 'data', 'server.db'))
  db.prepare('INSERT INTO claude_code_sessions(id, agent_id, data) VALUES(?,?,?)').run(id, env.throwaway, JSON.stringify({
    id, agentId: env.throwaway, repoId: 'r1', cwd: wt, title: 'Add greeting helper', prompt: 'p', source: 'agent', engine: 'claude-code', model: 'claude-sonnet-4-5', branch: 'cc/add-greeting-helper',
    state: 'done', live: false, files: [], costUsd: 0.1, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: now - 60_000, startedAt: now - 60_000, result: { at: now, base: 'origin/main' },
  }))
  db.close()
  await page.addInitScript(({ id, reply }: any) => {
    const orig = window.fetch.bind(window), now = Date.now()
    const events = [{ kind: 'note', text: 'Owner: add a greeting', from: 'owner' }, { kind: 'text', text: reply }, { kind: 'result', costUsd: 0.1, turns: 1, durationMs: 9_000, subtype: 'success' }].map((e, i) => ({ seq: i + 1, at: now - 5000 + i, ...e }))
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === `/api/claude-code/sessions/${id}/events`) return new Response(JSON.stringify(events.filter((e) => e.seq > Number(u.searchParams.get('after') ?? 0))), { status: 200, headers: { 'content-type': 'application/json' } })
      const slow = window as any // a test makes the folder lookup or a save slow, or a save refused
      if (slow.lookupMs && u.pathname === `/api/claude-code/sessions/${id}/files`) await new Promise((r) => setTimeout(r, slow.lookupMs))
      if (init?.method === 'PUT' && u.pathname === `/api/claude-code/sessions/${id}/file`) {
        if (slow.saveMs) await new Promise((r) => setTimeout(r, slow.saveMs))
        if (slow.refuse) return new Response(JSON.stringify({ error: 'The file changed' }), { status: 409, headers: { 'content-type': 'application/json' } })
      }
      return orig(input, init)
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x: string) => { (window as any).copiedText = x }, readText: async () => '', write: async () => {} } })
  }, { id, reply: REPLY })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openSessionTab(page, id)
  if (await page.locator('.cs-chat.over').isVisible()) { await page.keyboard.press('ControlOrMeta+o'); await expect(page.locator('.cs-chat.over')).toHaveCount(0) } // at 900px the chat lies over the tab
  const scroll = page.getByTestId('code-session').locator('.ct-scroll')
  await expect(scroll.getByRole('button', { name: 'greeting.ts' })).toBeVisible({ timeout: 15_000 })
  return scroll
}
const linkIn = (scroll: Locator, name: string) => scroll.getByRole('button', { name, exact: true })
/** The marked line is on screen, inside the box that scrolls. */
const lineShown = (box: Locator) => expect.poll(() => box.evaluate((el) => { const h = el.querySelector('.fr-hit')?.getBoundingClientRect(), b = el.getBoundingClientRect(); return !!h && h.top >= b.top && h.bottom <= b.bottom })).toBe(true)
/** The text on the marked line. */
const lineText = (box: Locator) => box.evaluate((el) => {
  const h = el.querySelector('.fr-hit')!.getBoundingClientRect()
  const r = document.caretRangeFromPoint(el.querySelector('.fr-src')!.getBoundingClientRect().left + 40, h.top + h.height / 2)!
  const code = r.startContainer.parentElement!.closest('code')!, upTo = document.createRange()
  upTo.setStart(code, 0); upTo.setEnd(r.startContainer, r.startOffset)
  const all = code.textContent!, at = upTo.toString().length
  return all.slice(all.lastIndexOf('\n', at - 1) + 1, (all.indexOf('\n', at) + 1 || all.length + 1) - 1)
})

const question = (page: any, name: string): Locator => page.getByRole('dialog', { name }).or(page.getByRole('alertdialog', { name }))
/** Types at the top of the open editor and presses a button `ms` later: well inside the 500 ms Autosave waits, however busy the machine is, unless told otherwise. */
const typeIn = (box: Locator, text: string, press: string, ms = 60) => box.evaluate(async (el, { text, press, ms }) => {
  const ta = el.querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, text + ta.value); ta.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise((r) => setTimeout(r, ms)); (el.querySelector<HTMLElement>(press) ?? document.querySelector<HTMLElement>(press))!.click()
}, { text, press, ms })
/** A row of the open menu, as something typeIn can press: menus are drawn outside the panel. */
const menuRow = async (page: any, name: string) => { await page.getByRole('menu').getByRole('menuitem', { name, exact: true }).evaluate((el: HTMLElement) => { el.dataset.pick = '' }); return '[data-pick]' }

test('a click shows the file over the chat at its line, and Escape goes back to the link', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const link = linkIn(scroll, 'greeting.ts')
  await link.click()
  const dialog = page.getByRole('dialog', { name: 'greeting.ts' })
  await expect(dialog).toBeVisible()
  const code = dialog.getByTestId('files-code')
  await lineShown(code)
  expect(await lineText(code)).toBe('export const greeting90 = "hello 90"')
  await expect(page.getByTestId('code-files')).toHaveCount(0) // the side panel is left alone
  await expect(code).toBeFocused() // the arrow keys scroll the text
  expect(await code.locator('.fr-gutter').evaluate((el) => el.clientHeight >= el.scrollHeight)).toBe(true) // the numbers go all the way down, not only over the first screenful
  await shot(page, 'dialog', info)
  const top = await code.evaluate((el) => el.scrollTop)
  await page.keyboard.press('PageDown')
  await expect.poll(() => code.evaluate((el) => el.scrollTop)).toBeGreaterThan(top)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(link).toBeFocused()
  // The keyboard way in and out.
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(code).toBeFocused()
  await shot(page, 'dialog-keyboard', info)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(link).toBeFocused()
  // A Markdown file at a line is its source at that line, whatever view it was left in; without one it is as it was left.
  await linkIn(scroll, 'its title').click()
  const guide = page.getByRole('dialog', { name: 'guide.md' })
  await guide.getByTestId('files-render').click()
  await expect(guide.getByRole('heading', { name: 'The guide' })).toBeVisible()
  await page.keyboard.press('Escape')
  await linkIn(scroll, 'guide.md').click()
  await lineShown(guide.getByTestId('files-code'))
  expect(await lineText(guide.getByTestId('files-code'))).toBe('Paragraph 40.')
  await guide.getByTestId('files-render').click() // and Preview still turns it over
  await expect(guide.getByRole('heading', { name: 'The guide' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Open in panel, a Ctrl or Cmd click and a folder go to the side panel', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  await linkIn(scroll, 'greeting.ts').click()
  const dialog = page.getByTestId('file-dialog'), files = page.getByTestId('code-files')
  await dialog.getByTestId('files-code').waitFor()
  await page.getByTestId('file-dialog-panel').click()
  await expect(dialog).toHaveCount(0)
  await lineShown(files.getByTestId('files-code'))
  expect(await lineText(files.getByTestId('files-code'))).toBe('export const greeting90 = "hello 90"')
  await shot(page, 'panel', info)
  await linkIn(scroll, 'guide.md').click({ modifiers: ['ControlOrMeta'] })
  await expect(files.getByTestId('files-preview')).toContainText('Paragraph 40.')
  await expect(dialog).toHaveCount(0)
  await linkIn(scroll, 'the folder').click()
  await expect(files.locator('.fv-row[data-path="src/short.ts"]')).toBeVisible()
  await expect(files).toHaveAttribute('data-open', 'tree')
  await expect(dialog).toHaveCount(0)
  // With the panel in use, a click on a link still shows the file over the chat and leaves the panel as it is.
  await linkIn(scroll, 'greeting.ts').click()
  await lineShown(dialog.getByTestId('files-code'))
  await expect(files).toHaveAttribute('data-open', 'tree')
  await page.keyboard.press('Escape')
  await expect(linkIn(scroll, 'greeting.ts')).toBeFocused()
})

test('a file that cannot be shown says why', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const dialog = page.getByTestId('file-dialog'), away = () => page.keyboard.press('Escape')
  await linkIn(scroll, 'gone.ts').click()
  await expect(dialog.getByTestId('files-err')).toContainText('This file was not found. It may have been renamed, moved or deleted.')
  await shot(page, 'missing', info)
  writeFileSync(join(wt, 'src', 'gone.ts'), 'one\ntwo\nback again\n')
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog.getByTestId('files-code')).toContainText('back again')
  rmSync(join(wt, 'src', 'gone.ts')) // deleted while it is open
  await expect(dialog.getByTestId('files-gone')).toContainText('This file was renamed or deleted. It is shown as it was.', { timeout: 10_000 })
  await away()
  await linkIn(scroll, 'blob.bin').click()
  await expect(dialog.getByTestId('files-binary')).toContainText('No preview for this file. Binary, 7 B.')
  await shot(page, 'binary', info)
  await away()
  await linkIn(scroll, 'past the end').click()
  await expect(dialog.getByTestId('files-past-end')).toHaveText('Line 900 is past the end of this file. It has 2 lines.')
  await expect(dialog.locator('.fr-hit')).toHaveCount(0)
  await away()
  await linkIn(scroll, 'big.log').click() // over the preview limit: read on in slices until the line is there
  await expect(dialog.getByTestId('files-large')).toContainText('Large file:')
  await lineShown(dialog.getByTestId('files-code'))
  expect(await lineText(dialog.getByTestId('files-code'))).toBe('row 45000 the tide at the harbour gate was measured again')
  await shot(page, 'large', info)
  await away()
  await expect(dialog).toHaveCount(0)
})

test('links have the reply menu, and Copy file puts the file on the clipboard', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const menu = page.getByRole('menu'), row = (name: string) => menu.getByRole('menuitem', { name, exact: true })
  const link = linkIn(scroll, 'greeting.ts'), uri = pathToFileURL(join(wt, 'src', 'greeting.ts')).href
  await link.click({ button: 'right' })
  for (const name of ['Open file', 'Open in panel', 'Open in editor', 'Copy file', 'Copy relative path', 'Copy path']) await expect(row(name)).toBeVisible()
  await shot(page, 'menu', info)
  await row('Copy file').click()
  await expect(page.getByText('File copied')).toBeVisible()
  const got = await copied(env)
  expect(got).toHaveLength(1)
  expect(got[0]!['text/uri-list']).toBe(uri)
  if (process.platform === 'linux') expect(Object.entries(got[0]!).find(([k]) => k.includes('x-special/gnome-copied-files'))?.[1]).toBe(`copy\n${uri}`)
  await link.click({ button: 'right' })
  await row('Copy path').click()
  expect(await page.evaluate(() => (window as any).copiedText)).toBe(join(wt, 'src', 'greeting.ts'))
  // From the menu the file opens over the chat too, and the link gets the focus back.
  await link.click({ button: 'right' })
  await row('Open file').click()
  await lineShown(page.getByTestId('file-dialog').getByTestId('files-code'))
  await page.keyboard.press('Escape')
  await expect(link).toBeFocused()
  // A folder and a file that is gone cannot be copied; a web link has its own rows.
  for (const name of ['the folder', 'gone.ts']) {
    await linkIn(scroll, name).click({ button: 'right' })
    await expect(row('Copy path')).toBeVisible()
    await expect(row('Copy file')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  await linkIn(scroll, 'the docs').click({ button: 'right' })
  for (const name of ['Open', 'Open beside', 'Open in system browser', 'Copy link']) await expect(row(name)).toBeVisible()
  await page.keyboard.press('Escape')
  // The Files tree has the same row, for files only.
  await linkIn(scroll, 'the folder').click()
  const files = page.getByTestId('code-files')
  await files.locator('.fv-row[data-path="src/short.ts"]').click({ button: 'right' })
  await shot(page, 'files-menu', info)
  await row('Copy file').click()
  await expect.poll(async () => (await copied(env)).length).toBe(2)
  expect((await copied(env))[1]!['text/uri-list']).toBe(pathToFileURL(join(wt, 'src', 'short.ts')).href)
  await files.locator('.fv-row[data-path="src"]').click({ button: 'right' })
  await expect(row('Copy path')).toBeVisible()
  await expect(row('Copy file')).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('leaving an edit: Autosave saves it on the way out, and Discard never leaves it on disk', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const file = join(wt, 'src', 'greeting.ts'), was = readFileSync(file, 'utf8'), disk = () => readFileSync(file, 'utf8')
  const dialog = page.getByRole('dialog', { name: 'greeting.ts' }), ask = question(page, 'Discard your changes?'), slow = question(page, 'Leave before this file is saved?')
  const edit = async () => { await linkIn(scroll, 'greeting.ts').click(); await dialog.getByTestId('files-edit').click(); await expect(dialog.getByTestId('files-editor')).toBeFocused() }
  const typeThen = (text: string, press: string, ms?: number) => typeIn(dialog, text, press, ms)
  const close = '[aria-label="Close"]', cancel = '[data-testid="files-cancel"]', past = () => page.waitForTimeout(1200) // longer than Autosave waits

  // Autosave on (the default): saved, and nothing is asked.
  await edit(); await typeThen('// one\n', close)
  await expect(dialog).toHaveCount(0)
  await expect(ask).toHaveCount(0)
  await expect(linkIn(scroll, 'greeting.ts')).toBeFocused()
  expect(disk()).toBe(`// one\n${was}`)
  // A save on its way is waited for, and what was typed since goes with it.
  await page.evaluate(() => { (window as any).saveMs = 700 })
  await edit(); await typeThen('// two\n', '.fv-path', 600); await typeThen('// three\n', close)
  await expect(dialog).toHaveCount(0)
  expect(disk()).toBe(`// three\n// two\n// one\n${was}`)
  // A server that does not answer: the question comes instead. What was sent cannot be taken back, so it does not offer to discard it.
  await page.evaluate(() => { (window as any).saveMs = 6000 })
  await edit(); await typeThen('// four\n', close)
  await expect(slow).toBeVisible()
  await expect(ask).toHaveCount(0)
  await shot(page, 'still-saving', info)
  await slow.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByTestId('files-saved')).toBeVisible({ timeout: 15_000 })
  await dialog.getByTestId('files-edit').click()
  await typeThen('// left\n', close)
  await slow.getByRole('button', { name: 'Leave' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(disk, { timeout: 15_000 }).toContain('// left\n// four\n')
  // The editor's own Cancel waits for a save on its way too: Discard is offered only for what was not sent.
  await page.evaluate(() => { (window as any).saveMs = 1000 })
  const sent = disk()
  await edit(); await typeThen('// sent\n', cancel, 600)
  await expect(dialog.getByTestId('files-code')).toContainText('// sent')
  await expect(ask).toHaveCount(0)
  expect(disk()).toBe(`// sent\n${sent}`)
  await dialog.getByTestId('files-edit').click()
  await typeThen('// sent too\n', '.fv-path', 600); await typeThen('// not sent\n', cancel)
  await expect(ask).toBeVisible()
  expect(disk()).toBe(`// sent too\n// sent\n${sent}`)
  await ask.getByRole('button', { name: 'Discard' }).click()
  await past(); await past()
  expect(disk()).toBe(`// sent too\n// sent\n${sent}`)
  await page.evaluate(() => { (window as any).saveMs = 0 })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  writeFileSync(file, was)

  // The editor's own Cancel asks, and Autosave waits for the answer: no goes on saving, yes drops the edit for good.
  await edit(); await typeThen('// five\n', cancel)
  await expect(ask).toBeVisible()
  await shot(page, 'discard', info)
  await past()
  expect(disk()).toBe(was)
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(disk).toBe(`// five\n${was}`)
  await typeThen('// six\n', cancel)
  await ask.getByRole('button', { name: 'Discard' }).click()
  await expect(dialog.getByTestId('files-code')).toContainText('// five')
  await past()
  expect(disk()).toBe(`// five\n${was}`)
  await dialog.getByTestId('files-edit').click() // and the next edit is saved again
  await typeThen('// seven\n', '.fv-path')
  await expect.poll(disk).toBe(`// seven\n// five\n${was}`)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)

  // A save that is refused is asked about, and Discard keeps what is on disk.
  info.annotations.push({ type: 'allow-console-error', description: 'status of 409' })
  const now = disk()
  await page.evaluate(() => { (window as any).refuse = true })
  await edit(); await typeThen('// eight\n', close)
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog.getByTestId('files-conflict')).toBeVisible()
  await expect(dialog.getByTestId('files-editor')).toHaveValue(`// eight\n${now}`)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.evaluate(() => { (window as any).refuse = false })
  await ask.getByRole('button', { name: 'Discard' }).click()
  await expect(dialog).toHaveCount(0)
  await past()
  expect(disk()).toBe(now)

  // Autosave off: always asked.
  await edit(); await dialog.getByRole('checkbox', { name: 'Autosave' }).click()
  await typeThen('// nine\n', close)
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Discard' }).click()
  await expect(dialog).toHaveCount(0)
  await past()
  expect(disk()).toBe(now)
  // The Files view asks the same way: with Autosave on, going back saves.
  await linkIn(scroll, 'greeting.ts').click({ modifiers: ['ControlOrMeta'] })
  const files = page.getByTestId('code-files')
  await files.getByTestId('files-edit').click()
  await files.getByRole('checkbox', { name: 'Autosave' }).click()
  await files.getByTestId('files-editor').pressSequentially('// ten ')
  await files.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(files).toHaveAttribute('data-open', 'tree')
  await expect(ask).toHaveCount(0)
  await expect.poll(disk).toContain('// ten ')
})

test('Open preview in the Files menu asks before it closes an unsaved edit', async ({ page, env }, info) => {
  test.skip(info.project.name.startsWith('small'), 'a narrow panel shows the tree or the file, never both')
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const file = join(wt, 'src', 'greeting.ts'), guide = join(wt, 'docs', 'guide.md'), was = readFileSync(file, 'utf8'), guideWas = readFileSync(guide, 'utf8')
  const files = page.getByTestId('code-files'), editor = files.getByTestId('files-editor'), ask = question(page, 'Discard your changes?')
  const row = (path: string) => files.locator(`.fv-row[data-path="${path}"]`), title = files.getByRole('heading', { name: 'The guide' })
  const preview = async () => { await row('docs/guide.md').click({ button: 'right' }); await page.getByRole('menu').getByRole('menuitem', { name: 'Open preview', exact: true }).click() }
  const answer = (name: string) => ask.getByRole('button', { name }).click()
  await linkIn(scroll, 'the folder').click()
  const divider = page.getByRole('separator', { name: /^Resize (columns|Stage)$/ }).filter({ visible: true }).last()
  await divider.focus()
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft') // room for the tree beside the file
  await row('docs').click()
  await row('src/greeting.ts').click()
  // Autosave off: no keeps the edit and the file, yes opens the other one.
  await files.getByTestId('files-edit').click()
  await files.getByRole('checkbox', { name: 'Autosave' }).click()
  await typeIn(files, '// one\n', '.fv-path')
  await preview()
  await expect(ask).toBeVisible()
  await shot(page, 'preview-asks', info)
  await answer('Cancel')
  await expect(editor).toHaveValue(`// one\n${was}`)
  await preview()
  await answer('Discard')
  await expect(title).toBeVisible()
  expect(readFileSync(file, 'utf8')).toBe(was)
  // The file being edited is its own case: the preview replaces the editor.
  await files.getByTestId('files-render').click()
  await files.getByTestId('files-edit').click()
  await typeIn(files, 'two\n', '.fv-path')
  await preview()
  await expect(ask).toBeVisible()
  await answer('Cancel')
  await expect(editor).toHaveValue(`two\n${guideWas}`)
  await preview()
  await answer('Discard')
  await expect(title).toBeVisible()
  expect(readFileSync(guide, 'utf8')).toBe(guideWas)
  // Autosave on, and the save was refused.
  info.annotations.push({ type: 'allow-console-error', description: 'status of 409' })
  await page.evaluate(() => { (window as any).refuse = true })
  await row('src/greeting.ts').click()
  await files.getByTestId('files-edit').click()
  await files.getByRole('checkbox', { name: 'Autosave' }).click()
  await typeIn(files, '// three\n', '.fv-path')
  await expect(files.getByTestId('files-conflict')).toBeVisible()
  await preview()
  await expect(ask).toBeVisible()
  await page.evaluate(() => { (window as any).refuse = false })
  await answer('Discard')
  await expect(title).toBeVisible()
  expect(readFileSync(file, 'utf8')).toBe(was)
  // Autosave on: saved on the way, nothing is asked.
  await row('src/greeting.ts').click()
  await files.getByTestId('files-edit').click()
  await typeIn(files, '// four\n', '.fv-path')
  await preview()
  await expect(title).toBeVisible()
  await expect(ask).toHaveCount(0)
  expect(readFileSync(file, 'utf8')).toBe(`// four\n${was}`)
})

test('a folder picked in the path asks before it closes an unsaved edit', async ({ page, env }, info) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const file = join(wt, 'src', 'greeting.ts'), was = readFileSync(file, 'utf8')
  const files = page.getByTestId('code-files'), editor = files.getByTestId('files-editor'), ask = question(page, 'Discard your changes?')
  const beside = () => files.getByRole('button', { name: 'Entries beside src' }).click()
  const toDocs = async () => { await beside(); await page.getByRole('menu').getByRole('menuitem', { name: 'docs', exact: true }).click() }
  const inDocs = async () => { await expect(files).toHaveAttribute('data-open', 'tree'); await expect(files.locator('.fv-row[data-path="docs/guide.md"]')).toBeVisible() }
  const edit = async () => { await linkIn(scroll, 'greeting.ts').click({ modifiers: ['ControlOrMeta'] }); await files.getByTestId('files-edit').click() }
  // Autosave off: no keeps the edit, yes shows the folder.
  await edit()
  await files.getByRole('checkbox', { name: 'Autosave' }).click()
  await typeIn(files, '// one\n', '.fv-path')
  await toDocs()
  await expect(ask).toBeVisible()
  await shot(page, 'path-asks', info)
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(editor).toHaveValue(`// one\n${was}`)
  await toDocs()
  await ask.getByRole('button', { name: 'Discard' }).click()
  await inDocs()
  expect(readFileSync(file, 'utf8')).toBe(was)
  // Autosave on: what was typed just before the pick is saved on the way, and nothing is asked.
  await edit()
  await files.getByRole('checkbox', { name: 'Autosave' }).click()
  await beside()
  await typeIn(files, '// two\n', await menuRow(page, 'docs'))
  await inDocs()
  await expect(ask).toHaveCount(0)
  expect(readFileSync(file, 'utf8')).toBe(`// two\n${was}`)
})

test('another folder picked in the Files header asks before it closes an unsaved edit', async ({ page, env }, info) => {
  test.skip(info.project.name.startsWith('small'), 'a narrow panel shows the tree or the file, never both')
  test.setTimeout(120_000)
  const outside = join(root, 'outside')
  mkdirSync(outside); writeFileSync(join(outside, 'notes.txt'), 'notes\n')
  const call = (method: string, path: string, body?: unknown) => fetch(`${env.url}/api/claude-code/host-folders${path}`, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const { id } = await (await call('POST', '', { path: outside })).json() as { id: string }
  try {
    const scroll = await boot(page, env)
    const file = join(wt, 'src', 'greeting.ts'), was = readFileSync(file, 'utf8')
    const files = page.getByTestId('code-files'), editor = files.getByTestId('files-editor'), scope = files.getByTestId('files-scope'), ask = question(page, 'Discard your changes?')
    const show = async (name: string) => { await scope.click(); await page.getByRole('menu').getByRole('menuitem', { name, exact: true }).click() }
    const shown = async () => { await expect(scope).toHaveText('outside'); await expect(files.locator('.fv-row[data-path="notes.txt"]')).toBeVisible() }
    await linkIn(scroll, 'the folder').click()
    const divider = page.getByRole('separator', { name: /^Resize (columns|Stage)$/ }).filter({ visible: true }).last()
    await divider.focus()
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft') // room for the tree beside the file
    const edit = async () => { await files.locator('.fv-row[data-path="src/greeting.ts"]').click(); await files.getByTestId('files-edit').click() }
    // Autosave off: no keeps the edit and the folder, yes shows the other one. The folder already shown closes nothing, so it asks nothing.
    await edit()
    await files.getByRole('checkbox', { name: 'Autosave' }).click()
    await typeIn(files, '// one\n', '.fv-path')
    await show('outside')
    await expect(ask).toBeVisible()
    await shot(page, 'folder-asks', info)
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(editor).toHaveValue(`// one\n${was}`)
    await show('Worktree')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(ask).toHaveCount(0)
    await expect(editor).toHaveValue(`// one\n${was}`)
    await show('outside')
    await ask.getByRole('button', { name: 'Discard' }).click()
    await shown()
    expect(readFileSync(file, 'utf8')).toBe(was)
    // Autosave on: what was typed just before the pick is saved on the way, and nothing is asked.
    await show('Worktree')
    await edit()
    await files.getByRole('checkbox', { name: 'Autosave' }).click()
    await scope.click()
    await typeIn(files, '// two\n', await menuRow(page, 'outside'))
    await shown()
    await expect(ask).toHaveCount(0)
    expect(readFileSync(file, 'utf8')).toBe(`// two\n${was}`)
  } finally { await call('DELETE', `/${id}`) }
})

test('a link still being looked up opens nothing over the tab chosen since', async ({ page, env }) => {
  test.setTimeout(120_000)
  const scroll = await boot(page, env)
  const chips = page.locator('.top-rail .bs-body'), front = page.locator('.top-rail .bs-body[aria-selected="true"]')
  const session = (await front.getAttribute('aria-label'))!
  await page.keyboard.press('ControlOrMeta+t') // another tab to go to
  await page.getByTestId('newtab').waitFor()
  const other = (await front.getAttribute('aria-label'))!
  expect(other).not.toBe(session)
  await chips.and(page.getByRole('tab', { name: session, exact: true })).click()
  for (const [link, ms] of [['its title', 1500], ['the folder', 200]] as const) { // a file past the 300 ms wait; a folder that answers before it
    await expect(linkIn(scroll, link)).toBeVisible()
    await page.evaluate((ms) => { (window as any).lookupMs = ms }, ms)
    await linkIn(scroll, link).evaluate(async (el, other) => {
      (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 50))
      ;[...document.querySelectorAll<HTMLElement>('.top-rail .bs-body')].find((x) => x.getAttribute('aria-label') === other)!.click()
    }, other)
    await page.waitForTimeout(ms + 600)
    await expect(page.getByTestId('file-dialog')).toHaveCount(0)
    await expect(page.getByTestId('code-files').filter({ visible: true })).toHaveCount(0)
    await expect(front).toHaveAttribute('aria-label', other)
    await chips.and(page.getByRole('tab', { name: session, exact: true })).click()
  }
  // The tab is as usable as before.
  await linkIn(scroll, 'the folder').click()
  await expect(page.getByTestId('code-files').filter({ visible: true })).toHaveAttribute('data-open', 'tree')
})
