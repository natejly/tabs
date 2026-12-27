import { createHash } from 'node:crypto'
import { closeSync, createReadStream, mkdtempSync, openSync, rmSync, statSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, SHOWN_CHAT, test } from '../fixtures'
import { openLibraryTab } from '../library'

const MB = 1024 * 1024
const BIG = 200 * MB // over every size the app used to stop at on the way in (100 MB) and out (50 to 110 MB)
const BOT = 'Big Files'
const NAME = 'survey.bin'
let bot = '', kept = '', dir = '', src = ''

/** A file of `bytes`, written a piece at a time (never committed, never whole in memory). Each MB differs, so a lost or doubled piece shows in the hash. */
function bigFile(file: string, bytes: number, text: boolean): string {
  const fd = openSync(file, 'w')
  try {
    for (let n = 0; n < bytes; n += MB) {
      const chunk = text ? Buffer.alloc(MB, `line of notes ${n / MB}\n`) : Buffer.alloc(MB, n / MB % 251)
      if (!text && !n) chunk.set([0x00, 0xff, 0xfe, 0x01]) // not text
      writeSync(fd, chunk, 0, Math.min(MB, bytes - n))
    }
  } finally { closeSync(fd) }
  return file
}
async function sha(file: string): Promise<string> {
  const h = createHash('sha256')
  for await (const c of createReadStream(file)) h.update(c as Buffer)
  return h.digest('hex')
}

deleteBotsItCreates()
test.beforeAll(async ({ env }) => {
  dir = mkdtempSync(join(tmpdir(), 'tabs-big-files-'))
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  bot = (await call('POST', '/api/agents', { name: BOT })).id
  const note = await call('POST', '/api/files', { agentId: bot, name: 'about.md', text: '# About\n' })
  src = bigFile(join((await call('GET', `/api/files/${note.id}/location`)).dir, NAME), BIG, false) // as the Bot's own tools leave it
  await expect.poll(async () => kept = (await call('GET', `/api/files?agentId=${bot}`) as { id: string; name: string }[]).find((f) => f.name === NAME)?.id ?? '', { timeout: 30_000 }).not.toBe('')
})
test.afterAll(() => { for (const f of [dir, src]) if (f) rmSync(f, { recursive: true, force: true }) })

test('a 200 MB attachment uploads from the composer and is sent', async ({ page }) => {
  test.setTimeout(240_000)
  const file = bigFile(join(dir, 'big-notes.txt'), BIG, true)
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const box = page.locator(`${SHOWN_CHAT} .composer textarea`)
  await expect(box).toBeVisible()
  const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/attachments') && r.request().method() === 'POST', { timeout: 200_000 })
  await page.locator(`${SHOWN_CHAT} .composer input[type="file"]`).setInputFiles(file) // by path: the renderer streams it, nothing holds the file whole
  const res = await uploaded
  expect(res.status()).toBe(200)
  expect(await res.json()).toMatchObject({ name: 'big-notes.txt', size: BIG })
  const chip = page.locator(`${SHOWN_CHAT} .composer .attachment.doc`)
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveAttribute('aria-busy', 'false')
  await expect(chip).not.toHaveClass(/failed/)
  await box.fill('here is the big one')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .doc-card`)
  await expect(card).toHaveCount(1, { timeout: 30_000 })
  await expect(card).toContainText('big-notes.txt')
  rmSync(file)
})

test('Save as writes all of a 200 MB file only the Bot’s folder holds, and says why when it cannot', async ({ page, env }) => {
  test.setTimeout(180_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'The original file is gone' })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const entries = [{
    seq: 1, updatedSeq: 1, entryId: 'big1', agentId: bot, sessionId: agents.find((a) => a.id === bot)!.currentSessionId, createdAt: Date.now(),
    body: { kind: 'widget', pluginId: 'files', type: 'files.delivered', state: 'active', fallback: NAME, data: { files: [{ id: kept, name: NAME, size: BIG, kind: 'other', version: 1 }] } },
  }]
  await page.addInitScript(({ id, entries }) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: bot, entries })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const card = page.locator(`${SHOWN_CHAT} .wg-card`, { hasText: 'Delivered' })
  await expect(card).toBeVisible()
  const out = join(dir, 'saved.bin')
  await env.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never }, out)
  await card.locator('.wg-df').hover() // the buttons show on hover
  const save = card.getByRole('button', { name: /Save .* as/ })
  await env.app.evaluate(() => { const g = globalThis as unknown as { fetch: unknown; __fetch: unknown }; g.__fetch = g.fetch; g.fetch = async () => new Response(null, { status: 404 }) })
  try {
    await save.click()
    await expect(card.getByRole('alert')).toHaveText('The original file is gone.') // the app's own sentence, through Electron's IPC
  } finally { await env.app.evaluate(() => { const g = globalThis as unknown as { fetch: unknown; __fetch: unknown }; g.fetch = g.__fetch }) }
  await save.click()
  await expect.poll(() => { try { return statSync(out).size } catch { return 0 } }, { timeout: 120_000, message: 'the file only appears whole' }).toBe(BIG)
  expect(await sha(out)).toBe(await sha(src))
  rmSync(out)
})

test('moving the mouse over a 200 MB file in the Library copies nothing; holding Option there does', async ({ page, env }, info) => {
  test.skip(info.project.name.startsWith('small'), 'the Library list shares the screen with the chat only in the large window')
  const asked = () => env.app.evaluate(() => (globalThis as unknown as { __staged: string[] }).__staged)
  await env.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { __staged: string[]; __was: never }
    g.__staged = []
    g.__was = (ipcMain as unknown as { _invokeHandlers: Map<string, never> })._invokeHandlers.get('desktop:stageDrag')!
    ipcMain.removeHandler('desktop:stageDrag')
    ipcMain.handle('desktop:stageDrag', (_e, _key, name: string) => { g.__staged.push(name); return true })
  })
  try {
    const pane = await openLibraryTab(page, BOT)
    await pane.getByRole('radio', { name: 'List' }).click()
    const big = pane.locator('.lib-lrow', { hasText: NAME }), small = pane.locator('.lib-lrow', { hasText: 'about.md' })
    await big.hover()
    await small.hover()
    await expect.poll(asked).toEqual(['about.md'])
    await big.hover()
    await page.keyboard.down('Alt') // the pointer is on the row already: the next move counts
    await big.hover({ position: { x: 60, y: 8 } })
    await expect.poll(asked).toEqual(['about.md', NAME])
  } finally {
    await page.keyboard.up('Alt')
    await env.app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('desktop:stageDrag'); ipcMain.handle('desktop:stageDrag', (globalThis as unknown as { __was: never }).__was) })
  }
})

test('a picture past what one message carries goes along as a copy the Bot can be shown, not the original', async ({ page }) => {
  // Wider than any model takes (8000 px).
  const wide = Buffer.from(await page.evaluate(async () => {
    const c = new OffscreenCanvas(9000, 24), g = c.getContext('2d')!
    g.fillStyle = 'teal'; g.fillRect(0, 0, 9000, 24)
    const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
    return btoa(String.fromCharCode(...b))
  }), 'base64')
  await page.locator(`.rail-bot[data-id="${bot}"]`).click()
  const composer = page.locator(`${SHOWN_CHAT} .composer`)
  await expect(composer.locator('textarea')).toBeVisible()
  const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/attachments') && r.request().method() === 'POST')
  await composer.locator('input[type="file"]').setInputFiles(Array.from({ length: 21 }, (_, i) => ({ name: `wide-${i + 1}.png`, mimeType: 'image/png', buffer: wide })))
  expect(await (await uploaded).json()).toMatchObject({ name: 'wide-21.jpg', kind: 'image' })
  await expect(composer.locator('.attachment.doc')).toHaveCount(1)
})
