import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import { openViewerMenu, viewerMenu } from '../viewerMenu'

type Env = { url: string; token: string }
const api = (env: Env) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot01 = async (call: ReturnType<typeof api>) => ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
const openFull = (page: import('@playwright/test').Page, name: string) => openLibraryFileFull(page, 'Bot 01', name)
const buttons = async (loc: import('@playwright/test').Locator) => (await loc.getByRole('button').allInnerTexts()).map((s) => s.trim()).filter(Boolean)

test('md fullscreen: view switch, live preview edit, file menu export, no Source button', async ({ page, env }) => {
  const call = api(env)
  // data: images are stripped by the url transform, so the sized image is a real file in the Bot's files (as in friction-2026-11-05-m5)
  const botId = await bot01(call)
  { const fd = new FormData(); fd.set('agentId', botId); fd.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'qa-size.png'); await fetch(env.url + '/api/files/upload', { method: 'POST', headers: { authorization: `Bearer ${env.token}` }, body: fd }) } // a document's relative image resolves in the Bot's files
  await call('POST', '/api/files', { agentId: botId, name: 'q.md', text: '# Title\n\nhello <b>raw</b> <script>window.__x=1</script>\n\n![a|120](qa-size.png)\n' })
  const full = await openFull(page, 'q.md')
  const mdButtons = await buttons(full)
  for (const b of ['Live preview', 'Side by side', 'History', 'Source', 'View source']) expect(mdButtons).not.toContain(b) // View | Edit is a segmented toggle (radios), the rest is in the Share menu
  await expect(full.getByRole('radio', { name: 'Edit' })).toBeVisible()
  await openViewerMenu(full)
  const mdItems = await page.getByRole('menuitem').or(page.getByRole('menuitemcheckbox')).allInnerTexts() // Side by side is a menuitemcheckbox
  for (const b of ['Side by side', 'Rename', 'Download']) expect(mdItems.map((t) => t.trim())).toContain(b)
  for (const b of ['Live preview', 'History', 'Source', 'View source', 'Edit']) expect(mdItems.map((t) => t.trim())).not.toContain(b) // history is the version chip
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined()
  await expect(full.locator('b', { hasText: 'raw' }).first()).toBeVisible()
  const img = full.locator('img').first()
  await expect(img).toHaveCSS('width', '120px') // |120 sizing syntax
  // file menu
  const more = full.getByRole('button', { name: /^(Share|More$)/ }) // a Stage tab's header calls it More
  await expect(more).toHaveCount(1)
})


test('html fullscreen: Edit source toggles', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'page.html', text: '<h1>Hello QA</h1>' })
  const full = await openFull(page, 'page.html')
  await expect(full.locator('iframe.viewer-frame')).toHaveAttribute('src', /^canvas:\/\/f\//)
  await full.getByRole('radio', { name: 'Edit' }).click()
  await expect(page.getByLabel('Edit page.html')).toContainText('<h1>Hello QA</h1>')
})

test('file menu opens with export + file actions (md)', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'm.md', text: '# M\n' })
  const full = await openFull(page, 'm.md')
  await openViewerMenu(full) // the header's one Share menu carries export and the file actions
  const items = (await page.getByRole('menuitem').allInnerTexts()).map((s) => s.trim())
  for (const m of ['Rename', 'Duplicate', 'Download', 'Export', 'Move to Trash']) expect(items).toContain(m)
  expect(items).not.toContain('Version history') // history is the version chip
})

test('live preview typing makes one version per session; agent edit refreshes open file', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'v.md', text: '# V\n\nbase\n' })
  const find = async () => ((await call('GET', `/api/files?agentId=${await bot01(call)}`)) as any[]).find((f) => f.name === 'v.md')
  const v0 = (await find()).version
  await page.evaluate(() => localStorage.setItem('boathouse.docView', 'classic')) // these steps drive the classic click-a-block editor; Edit in place is the default
  const full = await openFull(page, 'v.md')
  await full.getByRole('radio', { name: 'Edit' }).click() // View and Edit are one page; Edit makes the blocks editable in place
  await page.evaluate(() => getSelection()?.removeAllRanges()) // the card double-click left a selection over the page; a block ignores a click while text is selected
  await full.locator('.lp-block', { hasText: 'base' }).click()
  await full.locator('.cm-content').first().click()
  await page.keyboard.type('abc')
  await page.waitForTimeout(800); await page.keyboard.type('def')
  await page.keyboard.press('Meta+s')
  await page.waitForTimeout(1500)
  const f1 = await find()
  expect(f1.version, 'typing across a pause then Cmd+S is one saved version').toBe(v0 + 1)
  // external write
  await call('PUT', `/api/files/${f1.id}`, { text: '# V\n\nEXTERNAL\n', baseVersion: f1.version })
  await expect(full).toContainText('Updated by agent', { timeout: 10_000 }) // open editor with unsaved-vs-agent diff shows the conflict bar
  await expect(full.getByRole('button', { name: 'Keep mine' })).toBeVisible()
  await expect(full.getByRole('button', { name: 'Reload' })).toBeVisible()
})
