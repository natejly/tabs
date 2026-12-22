import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, test } from '../fixtures'
import { openSessionTab } from '../stage'

test.beforeEach(({}, info) => { for (const d of ['status of 404', 'status of 409']) info.annotations.push({ type: 'allow-console-error', description: d }) })

// A Claude Code session (real server, fake SDK) calls its own html_render tool over MCP, as the engine would. The page shows inline in the Code tab in the same sandboxed frame a Bot's page gets,
// with a picture from the session's folder embedded.
const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer): Buffer => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([l, body, c]) }
const png = (w: number, h: number): Buffer => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
test.afterEach(async ({ env }) => { for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => {}) })

test('a coding session publishes an HTML page: it shows inline in the Code tab, sandboxed, with its picture embedded', async ({ page, env }) => {
  test.setTimeout(240_000)
  const repo = join(mkdtempSync(join(tmpdir(), 'cc-pg-')), 'pg-repo'); mkdirSync(repo)
  for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', a, { cwd: repo })
  writeFileSync(join(repo, 'chart.png'), png(64, 40))
  const started = await call(env, 'POST', '/api/claude-code/sessions', { path: repo, engine: 'claude-code', prompt: 'Make a report', workspace: 'current', mode: 'skip', confirm: true })
  await openSessionTab(page, started.id)
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab.locator('.ct-scroll')).toContainText('Fake session: nothing ran.')

  const msg = tab.getByLabel('Message to the session')
  await msg.fill('render <!doctype html><body><h1 id="hi">Session page</h1><img id="pic" src="chart.png"></body>')
  await msg.press('ControlOrMeta+Enter')
  const said = async (): Promise<string> => JSON.stringify(await call(env, 'GET', `/api/claude-code/sessions/${started.id}/events`))
  await expect.poll(said, { timeout: 60_000 }).toContain('Fake render:')
  const log = await said()
  expect(log).not.toContain('Fake render failed')
  expect(log).toMatch(/Published page \S+ \(version 1\), 1 picture embedded/)
  expect(log).toContain('"kind":"page"')

  const row = tab.getByTestId('ct-page')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Fake caption')
  await expect(row.locator('.canvas-card-head')).toContainText('Fake page')
  const frame = row.locator('iframe')
  await expect(frame).toBeVisible({ timeout: 15_000 })
  expect(await frame.getAttribute('sandbox')).toBe('allow-scripts allow-downloads') // the Bot page's own sandbox
  expect(await frame.getAttribute('src')).toMatch(/^canvas:\/\/c\/[\w-]+\/1$/)
  const inside = page.frameLocator('[data-testid="code-session"] [data-testid="ct-page"] iframe')
  await expect(inside.locator('#hi')).toHaveText('Session page', { timeout: 15_000 })
  await expect.poll(() => inside.locator('#pic').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(64) // embedded as data:, the frame can fetch nothing
})
