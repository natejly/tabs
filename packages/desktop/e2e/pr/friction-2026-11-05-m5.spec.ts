import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'
import type { Page } from '@playwright/test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Remote images in markdown can never load (CSP img-src 'self' data: blob:). They render as a link chip and never make a request.
const SHOTS = '/tmp/bh-m5-shots'
// data: images are stripped by the url transform, so this is a real file. It is left in place: replies stay live across tests in the shared app, and out/renderer is gitignored and rebuilt.
function localPng(page: Page): string {
  if (!page.url().startsWith('file://')) throw new Error(`expected a file:// page to place the local image, got ${page.url()}`)
  const p = join(dirname(fileURLToPath(page.url())), `m5-local.png`)
  writeFileSync(p, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64'))
  return p
}
async function say(page: Page, text: string) {
  await expect(page.locator('.composer')).toBeVisible()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
}
const call = (env: { url: string; token: string }) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

test('a remote image in a reply is a link chip: no <img>, no request, inline, click opens externally', async ({ page, env, theme }) => {
  let hits = 0
  const srv = createServer((_q, r) => { hits++; r.writeHead(200, { 'content-type': 'image/png' }); r.end() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`
  const seen: string[] = []
  page.on('request', (q) => { if (q.url().includes(`:${port}`)) seen.push(q.url()) })
  localPng(page)
  const before = readFileSync(env.fakeScript, 'utf8')
  const long = `${base}/secret.png?x=1`
  writeFileSync(env.fakeScript, JSON.stringify({ m5: { match: 'm5 chip', tool: '', input: {}, reply: `Before ![chart](${long}) after\n\nAlso ![](${base}/noalt.png) tail\n\n![rel](m5-local.png)` }, ...JSON.parse(before) }, null, 2))
  try {
    await env.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[]; __real?: unknown }
      g.__opened = []; g.__real = shell.openExternal
      shell.openExternal = async (u: string) => { g.__opened.push(u) }
    })
    await say(page, 'm5 chip')
    const chips = page.locator('.md a.md-img-chip')
    await expect(chips).toHaveCount(2, { timeout: 30_000 })
    await expect(page.locator('.md img[alt="rel"]')).toHaveCount(1)
    await expect.poll(() => page.locator('.md img[alt="rel"]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    await page.waitForTimeout(1500)
    // 1. nothing remote is requested or embedded
    await expect(page.locator('.md img[src*="127.0.0.1"]')).toHaveCount(0)
    expect(seen).toEqual([])
    expect(hits).toBe(0)
    expect(await chips.allInnerTexts()).toEqual(['chart', '127.0.0.1'])
    // 2. the chip sits on the text line
    const p = page.locator('.md p:has(a.md-img-chip)').first()
    const r = await p.evaluate((el) => {
      const rect = (n: Node, s: string) => { const t = n as Text, i = t.data.indexOf(s), g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + s.length); return g.getBoundingClientRect() }
      const [a, , b] = [...el.childNodes], c = el.querySelector('a')!.getBoundingClientRect(), pr = el.getBoundingClientRect()
      return { before: rect(a!, 'Before'), after: rect(b!, 'after'), chip: c, p: pr, lh: parseFloat(getComputedStyle(el).lineHeight) }
    })
    for (const t of [r.before, r.after]) expect(Math.min(r.chip.bottom, t.bottom) - Math.max(r.chip.top, t.top)).toBeGreaterThan(0)
    expect(r.p.height).toBeLessThan(r.lh * 1.6)
    // 3. click goes through shell.openExternal, the app stays put
    expect(await chips.first().getAttribute('href')).toBe(long)
    const url0 = page.url(), second = `${base}/noalt.png` // the first line sits under the hover reaction bar, so click the second chip
    await chips.nth(1).click()
    await expect.poll(() => env.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)).toEqual([second])
    expect(page.url()).toBe(url0)
    expect(hits).toBe(0)
    // 5. screenshots for review
    mkdirSync(SHOTS, { recursive: true })
    await page.locator('.assistant').last().screenshot({ path: `${SHOTS}/chip-${theme}.png` })
  } finally {
    await env.app.evaluate(({ shell }) => { const g = globalThis as unknown as { __real?: typeof shell.openExternal }; if (g.__real) shell.openExternal = g.__real })
    writeFileSync(env.fakeScript, before)
    await new Promise((r) => srv.close(r))
  }
})

test('live preview: html embed stays a frame, local image keeps its grip, remote image is a chip without one', async ({ page, env }) => {
  const api = call(env)
  localPng(page)
  const bot = (await api('GET', '/api/agents') as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!
  { const fd = new FormData(); fd.set('agentId', bot.id); fd.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'm5-local.png'); await fetch(env.url + '/api/files/upload', { method: 'POST', headers: { authorization: `Bearer ${env.token}` }, body: fd }) } // a document's relative image resolves in the Bot's files
  await api('POST', '/api/files', { agentId: bot.id, name: 'some.html', text: '<!doctype html><p>hi</p>' })
  await api('POST', '/api/files', { agentId: bot.id, name: 'm5.md', text: `# M5\n\n![[some.html]]\n\n![local](m5-local.png)\n\n![remote](https://x.test/r.png)\n` })
  await page.evaluate(() => localStorage.setItem('boathouse.docView', 'classic')) // these steps drive the classic click-a-block editor; Edit in place is the default
  const doc = await openLibraryFileFull(page, 'Bot 01', 'm5.md')
  await doc.getByRole('radio', { name: 'Edit' }).click() // the live preview (grips, drag resize) is Edit; View is read-only
  await expect(doc.locator('.md-embed iframe')).toBeVisible({ timeout: 30_000 })
  await expect(doc.locator('.md-img img[alt="local"] + .md-img-grip')).toHaveCount(1)
  await expect.poll(() => doc.locator('.md-img img[alt="local"]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  await expect(doc.locator('a.md-img-chip')).toHaveText('remote')
  await expect(doc.locator('a.md-img-chip + .md-img-grip, .md-img:has(a.md-img-chip)')).toHaveCount(0)
  await expect(doc.locator('img[src*="x.test"]')).toHaveCount(0)
})
