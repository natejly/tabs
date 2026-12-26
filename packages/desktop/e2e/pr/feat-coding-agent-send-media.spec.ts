import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, openBotChat, test } from '../fixtures'
import { openSessionTab, showChat } from '../stage'

/** While a turn runs, ⌘/Ctrl+Enter holds the message for later; a second one on the empty box sends it now. */
const sendNow = async (msg: import('@playwright/test').Locator) => {
  await msg.press('ControlOrMeta+Enter')
  if (await msg.page().getByTestId('ct-send-now').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await msg.press('ControlOrMeta+Enter')
}

test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })

// A Claude Code session (real server, fake SDK) calls its own send_to_owner tool over MCP, as the engine would. The image lands in the Code tab as an agent message that opens full size;
// a file outside the folder, a secret and a link out are refused, and a PDF and a text file become cards.
const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer): Buffer => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([l, body, c]) }
const png = (w: number, h: number): Buffer => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const mkRepo = (name: string) => { const d = join(mkdtempSync(join(tmpdir(), 'cc-sm-')), name); mkdirSync(d); for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: d }); return d }
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a coding session sends the owner an image: it shows in the Code tab and opens full size; unsafe paths are refused', async ({ page, env }) => {
  test.setTimeout(240_000)
  const repo = mkRepo('sm-repo')
  writeFileSync(join(repo, 'chart.png'), png(64, 40))
  writeFileSync(join(repo, 'notes.pdf'), '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
  writeFileSync(join(repo, '.env'), 'SECRET=1')
  const outside = join(mkdtempSync(join(tmpdir(), 'cc-sm-out-')), 'out.png'); writeFileSync(outside, png(8, 8))
  symlinkSync(outside, join(repo, 'link.png'))
  // Started the way the owner starts one (the start box's own route); the fake engine then answers like the real one.
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Make a chart', workspace: 'current' })
  const s = { id: started.id as string }
  await showChat(page)
  await openSessionTab(page, s.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')

  const msg = tab.getByLabel('Message to the session')
  await msg.fill(`share chart.png notes.pdf .env link.png ${outside} nope.png`)
  await sendNow(msg)
  const said = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`))
  await expect.poll(said, { timeout: 60_000 }).toContain('Fake share:')
  const log = await said()
  expect(log).not.toContain('Fake share failed')
  expect(log).toContain('Sent an image and a PDF to the owner')
  for (const p of ['.env', 'link.png', 'nope.png']) expect(log).toContain(`Not sent: ${p}:`)
  expect(log).toMatch(/Not sent: \/[^"]*out\.png: Outside the session/)

  const row = tab.getByTestId('cm-row')
  await expect(row).toHaveCount(1) // one message; the refused files made nothing
  await expect(row).toContainText('Fake caption')
  const img = row.getByTestId('cm-image')
  await expect(img).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(64) // the real bytes arrived through the authenticated route
  await expect(row.getByTestId('cm-file')).toContainText('notes.pdf')
  await expect(row.getByTestId('cm-file')).not.toContainText('.env')

  await img.click()
  const lb = page.getByTestId('cc-lightbox')
  await expect(lb).toBeVisible()
  await expect(lb.getByTestId('cc-lightbox-img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(lb).toHaveCount(0)

  // The route serves a fixed type, never sniffed, and a PDF only as an attachment on request.
  const evs = (await call(env, 'GET', `/api/claude-code/sessions/${s.id}/events`)) as any
  const items = (Array.isArray(evs) ? evs : evs.events).find((e: any) => e.kind === 'media').items
  const [im, pdf] = items
  const r1 = await fetch(`${env.url}/api/claude-code/sessions/${s.id}/media/${im.id}`, { headers: { authorization: `Bearer ${env.token}` } })
  expect(r1.headers.get('content-type')).toBe('image/png'); expect(r1.headers.get('x-content-type-options')).toBe('nosniff'); expect(r1.headers.get('content-disposition')).toMatch(/^inline/)
  const r2 = await fetch(`${env.url}/api/claude-code/sessions/${s.id}/media/${pdf.id}?download=1&name=notes.pdf`, { headers: { authorization: `Bearer ${env.token}` } })
  expect(r2.headers.get('content-disposition')).toMatch(/^attachment; filename="notes\.pdf"/)
  expect((await fetch(`${env.url}/api/claude-code/sessions/${s.id}/media/${im.id}`)).status).toBeGreaterThanOrEqual(401) // not without the sign-in
  expect((await fetch(`${env.url}/api/claude-code/sessions/${s.id}/media/..%2F..%2Fetc%2Fpasswd`, { headers: { authorization: `Bearer ${env.token}` } })).status).toBe(404)
})
