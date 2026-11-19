import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const api = (env: Env) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot01 = async (call: ReturnType<typeof api>) => ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
const openFromFiles = async (page: import('@playwright/test').Page, name: string) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const tree = page.getByRole('navigation', { name: 'All files' })
  const file = tree.getByRole('button', { name, exact: true })
  if (!(await file.isVisible())) await tree.getByRole('button', { name: 'Bot 01' }).click() // folder may already be open
  await file.click()
  const full = page.locator('.fullview')
  await full.waitFor()
  return full
}

test('fullscreen edit: raw source, save, Escape and Done return to rendered', async ({ page, env }) => {
  const call = api(env)
  const id = await bot01(call)
  const find = async () => ((await call('GET', `/api/files?agentId=${id}`)) as { id: string; name: string; version: number }[]).find((f) => f.name === 'notes.md')!
  const before = await find()
  const full = await openFromFiles(page, 'notes.md')
  const live = full.getByRole('button', { name: 'Live preview', exact: true })
  const edit = full.getByRole('button', { name: 'Side by side', exact: true }) // markdown has no Edit button: a view switch (Live preview / Side by side) since #235
  await expect(live).toHaveAttribute('aria-pressed', 'true')
  await edit.click()
  const editor = page.getByLabel('Edit notes.md')
  await expect(editor).toBeVisible()
  await expect(editor).toContainText('# Notes') // raw markdown source, not rendered
  await editor.click()
  await page.keyboard.type('QA-MARKER')
  await page.keyboard.press('Meta+s')
  await expect(page.locator('.file-editor').getByRole('status')).toContainText('Saved')
  const after = await find()
  expect(after.version).toBeGreaterThan(before.version)
  expect((await call('GET', `/api/files/${after.id}`)).text).toContain('QA-MARKER')

  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect(live).toHaveAttribute('aria-pressed', 'true')
  await expect(full).toBeVisible()

  await edit.click()
  await expect(editor).toBeVisible()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expect(live).toHaveAttribute('aria-pressed', 'true')
})

test('fullscreen X goes to the Files page; Back returns to the picker', async ({ page }) => {
  let full = await openFromFiles(page, 'notes.md')
  await full.locator('.fullview-bar').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(full).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search titles and contents' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Files', exact: true })).toBeVisible()

  full = await openFromFiles(page, 'notes.md')
  await full.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(full).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'All files' })).toBeVisible()
})

test('html file renders in a canvas:// frame; Edit source / Rendered toggle', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'files-computer-page.html', text: '<h1>Hello QA</h1>' })
  const full = await openFromFiles(page, 'files-computer-page.html')
  const frame = full.locator('iframe.viewer-frame')
  await expect(frame).toHaveAttribute('src', /^canvas:\/\/f\//)
  await full.getByRole('button', { name: 'Edit source', exact: true }).click()
  await expect(page.getByLabel('Edit files-computer-page.html')).toContainText('<h1>Hello QA</h1>')
  await expect(frame).toHaveCount(0)
  await page.getByRole('button', { name: 'Rendered', exact: true }).click()
  await expect(frame).toHaveAttribute('src', /^canvas:\/\/f\//)
})

test('Bot panel Library: html Edit source toggles; Back to Files returns to the list', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'files-computer-side.html', text: '<p>Side QA</p>' })
  await page.locator('.rail').getByRole('button', { name: 'Bot 01' }).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.locator('.right-pane')
  await pane.getByRole('tab', { name: 'Library' }).click()
  await pane.getByRole('button', { name: 'files-computer-side.html', exact: true }).click()
  await expect(pane.locator('iframe.viewer-frame')).toHaveAttribute('src', /^canvas:\/\/f\//)
  await pane.getByRole('button', { name: 'Edit source', exact: true }).click()
  await expect(pane.getByLabel('Edit files-computer-side.html')).toContainText('<p>Side QA</p>')
  await pane.getByRole('button', { name: 'Back to Files', exact: true }).click()
  await expect(pane.getByRole('button', { name: 'files-computer-side.html', exact: true })).toBeVisible()
})
