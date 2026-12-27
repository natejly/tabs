import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteBotsItCreates, expect, SHOWN_CHAT, test } from '../fixtures'
import { openLibraryTab } from '../library'

// A file only the Bot's folder holds (a zip it wrote, a PDF too big to read) has no text and no stored copy. Download gave an error for it and Save as wrote an empty file.
const BOT = 'Folder Only'
const ZIP = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from(Array.from({ length: 9000 }, (_, i) => i % 256))]) // not UTF-8, or it would be taken for a text file
const NOTE = '# Tide table\n\nHigh water at noon.\n'
let bot = '', zip = '', zipAt = '', out = ''

deleteBotsItCreates()
test.beforeAll(async ({ env }) => {
  out = mkdtempSync(join(tmpdir(), 'folder-only-'))
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const call = async (method: string, path: string, body?: unknown) => (await fetch(env.url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>
  bot = (await call('POST', '/api/agents', { name: BOT })).id
  const note = await call('POST', '/api/files', { agentId: bot, name: 'tides.md', text: NOTE })
  zipAt = join((await call('GET', `/api/files/${note.id}/location`)).dir, 'photos.zip')
  writeFileSync(zipAt, ZIP) // as the Bot's own tools leave it
  await expect.poll(async () => {
    const files = await call('GET', `/api/files?agentId=${bot}`) as { id: string; name: string }[]
    return zip = files.find((f) => f.name === 'photos.zip')?.id ?? ''
  }, { timeout: 15_000 }).not.toBe('')
  const row = await call('GET', `/api/files/${zip}`)
  expect([row.kind, row.blobId, row.text, row.size], 'only the folder holds it').toEqual(['other', undefined, '', ZIP.length])
})
test.afterAll(() => rmSync(out, { recursive: true, force: true }))

test('Download gives the real file for one only the folder holds, and for a text file', async ({ page }) => {
  // What the page hands to the browser's download, without writing to the Downloads folder.
  await page.evaluate(() => {
    const w = window as unknown as { __saved: { name: string; bytes: number[] }[]; __blob?: Blob }
    w.__saved = []
    const make = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (b: Blob | MediaSource) => { w.__blob = b as Blob; return make(b) }
    HTMLAnchorElement.prototype.click = function () { const name = this.download; void w.__blob!.arrayBuffer().then((d) => w.__saved.push({ name, bytes: [...new Uint8Array(d)] })) }
  })
  const saved = () => page.evaluate(() => (window as unknown as { __saved: { name: string; bytes: number[] }[] }).__saved)
  const pane = await openLibraryTab(page, BOT), ql = page.locator('.ql-panel')
  for (const [i, [name, data]] of ([['photos.zip', ZIP], ['tides.md', Buffer.from(NOTE)]] as [string, Buffer][]).entries()) {
    await pane.locator('.lib-card', { hasText: name.replace(/\.md$/, '') }).getByRole('button').first().click()
    await ql.getByRole('button', { name: 'Download' }).click()
    await expect.poll(async () => (await saved()).length, { message: name }).toBe(i + 1)
    const got = (await saved())[i]!
    expect(got.name).toBe(name)
    expect(Buffer.from(got.bytes).equals(data), `${name} is the file itself, ${got.bytes.length} bytes`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(ql).toHaveCount(0)
  }
  await page.reload() // drops the stubs
  await page.locator('.rail').waitFor()
})

test('a Delivered card: Reveal shows the file in its folder, Save as writes all of it', async ({ page, env }) => {
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const entries = [{
    seq: 1, updatedSeq: 1, entryId: 'fo1', agentId: bot, sessionId: agents.find((a) => a.id === bot)!.currentSessionId, createdAt: Date.now(),
    body: { kind: 'widget', pluginId: 'files', type: 'files.delivered', state: 'active', fallback: 'photos.zip', data: { files: [{ id: zip, name: 'photos.zip', size: ZIP.length, kind: 'other', version: 1 }] } },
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

  const file = join(out, 'photos.zip')
  await env.app.evaluate(({ dialog, shell }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
    shell.showItemInFolder = ((p: string) => { (globalThis as { __shown?: string }).__shown = p }) as never
  }, file)
  await card.locator('.wg-df').hover() // the buttons show on hover
  await card.getByRole('button', { name: /Reveal/ }).click()
  await expect.poll(() => env.app.evaluate(() => (globalThis as { __shown?: string }).__shown)).toBe(zipAt)
  await card.getByRole('button', { name: /Save .* as/ }).click()
  await expect.poll(() => { try { return readFileSync(file).equals(ZIP) } catch { return false } }, { message: 'the saved copy is the whole file' }).toBe(true)
})
