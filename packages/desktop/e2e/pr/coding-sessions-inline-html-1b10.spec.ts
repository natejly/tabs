import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openSessionTab, showChat } from '../stage'

// A coding session (real server, fake engine calling the session's own MCP tools) checks a page with html_preview, then shows it with html_render. The pictures the page names in the session's
// folder are inside it, so they draw in a frame that can fetch nothing; one of them makes the page bigger than a plain page may be.
const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer): Buffer => { const l = Buffer.alloc(4), c = Buffer.alloc(4), body = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(body)); return Buffer.concat([l, body, c]) }
/** Bars on a plain ground; level 0 stores the pixels as they are, so the big one is big. */
const png = (w: number, h: number, level: number): Buffer => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = (y: number) => { const r = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { const on = x % (w / 8) > w / 40 && h - y < (h * (2 + ((Math.floor(x / (w / 8)) * 5) % 7))) / 9; r.set(on ? [68, 114, 196] : [236, 239, 244], 1 + x * 3) } return r }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, (_, y) => row(y))), { level })), chunk('IEND', Buffer.alloc(0))])
}
const PAGE = `<!doctype html><style>body{margin:0;padding:12px;font:13px system-ui;color:var(--bh-fg)}h1{margin:0 0 8px;font-size:15px}img{display:block;max-width:100%;height:auto;margin-bottom:8px}#bg{height:40px;background:url(out/small.png) repeat-x}</style>
<h1>Build times</h1><img id="big" src="out/big.png" width="480"><div id="bg"></div><img id="env" src=".env" alt="not shown">`

test('a coding session previews a page, then shows it with the pictures from its folder inside', async ({ page, env }) => {
  test.setTimeout(240_000)
  test.info().annotations.push({ type: 'allow-console-error', description: 'canvas://s-[a-f0-9]{32}/\\.env' }) // the refused picture stays a path, and the frame's policy blocks it
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const repo = join(mkdtempSync(join(tmpdir(), 'cc-pg-')), 'pg-repo'); mkdirSync(join(repo, 'out'), { recursive: true })
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  writeFileSync(join(repo, 'out', 'big.png'), png(1200, 700, 0)); writeFileSync(join(repo, 'out', 'small.png'), png(64, 40, 9)); writeFileSync(join(repo, '.env'), 'KEY=do-not-show')

  const { id } = await api('POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Make a report', workspace: 'current' }) as { id: string }
  await showChat(page)
  await openSessionTab(page, id)
  const tab = page.getByTestId('code-session').filter({ visible: true })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.', { timeout: 30_000 })
  const log = async (): Promise<string[]> => { const e = await api('GET', `/api/claude-code/sessions/${id}/events`); return (Array.isArray(e) ? e : e.events).map((x: unknown) => JSON.stringify(x)).filter((x: string) => x.includes('Fake tool')) }
  /** Sends the tool call as the owner's message, then returns what the tool answered. */
  const tool = async (name: string, args: object): Promise<string> => {
    const n = (await log()).length, msg = tab.getByLabel('Message to the session')
    await msg.fill(`tool ${name} ${JSON.stringify(args)}`)
    await msg.press('Enter')
    await expect.poll(async () => (await log()).length, { timeout: 90_000 }).toBeGreaterThan(n)
    return (await log()).at(-1)!
  }

  const seen = await tool('html_preview', { html: PAGE })
  expect(seen).toMatch(/Rendered at 728px wide.*2 pictures embedded|No Chrome or Chromium/) // a computer without a browser says so
  await expect(tab.getByTestId('cm-page')).toHaveCount(0) // a check, not an answer
  expect(await api('GET', '/api/approvals')).toEqual([])

  const said = await tool('html_render', { title: 'Build times', caption: 'The slow packages', html: PAGE })
  expect(said).toContain('2 pictures embedded.')
  expect(said).toMatch(/\.env: Refused/)
  const card = tab.getByTestId('cm-page')
  await expect(card).toHaveCount(1)
  await expect(tab.getByTestId('cm-row')).toContainText('The slow packages')
  await card.scrollIntoViewIfNeeded()
  const frame = card.locator('iframe')
  await expect(frame).toHaveCSS('opacity', '1', { timeout: 30_000 })
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  const inner = frame.contentFrame()
  const width = (sel: string) => inner.locator(sel).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)
  await expect.poll(() => width('#big')).toBe(1200)
  expect(await width('#env')).toBe(0)
  expect(await inner.locator('#env').getAttribute('src')).toBe('.env')
  expect(await inner.locator('#bg').evaluate((e) => getComputedStyle(e).backgroundImage)).toMatch(/^url\("data:image\/png;base64,/)
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(300) // the frame grew to the drawn picture
  await page.screenshot({ path: shotPath('coding-page-pictures', `${test.info().project.name}.png`) })

  await card.getByRole('button', { name: 'Open in tab' }).click()
  const full = page.getByTestId('code-view-page').locator('iframe')
  await expect.poll(() => full.contentFrame().locator('#big').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(1200)
})
