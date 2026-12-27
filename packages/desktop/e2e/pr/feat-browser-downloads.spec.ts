import { expect, test } from '../fixtures'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gotoUrl } from '../stage'

// Browser downloads: a download from an owner tab shows progress then done in the toolbar popover, opens in a viewer tab (own partition, narrow protocol, no scripts or network for HTML),
// "Show in Finder" / "Open with default app" go through main with a stubbed shell, and the list is on disk for the next launch.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
const hits: string[] = []
const BODY = 'hello downloads '.repeat(1250) // 20 000 bytes
const HTML = '<!doctype html><title>plain</title><p id="p">static text</p><script>document.title="SCRIPT-RAN"</script><img src="http://127.0.0.1:PORT/hit?html">'

test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    if (u.pathname === '/hit') { hits.push(u.search); res.end('x'); return }
    if (u.pathname === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Files</title><a id="t" href="/file.txt">txt</a> <a id="h" href="/page.html">html</a> <a id="b" href="/prog.command">cmd</a>'); return }
    if (u.pathname === '/file.txt') { // slow: progress is visible
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="report.txt"', 'content-length': String(BODY.length) })
      res.write(BODY.slice(0, 4000)); setTimeout(() => res.end(BODY.slice(4000)), 2500); return
    }
    if (u.pathname === '/page.html') { const h = HTML.replace('PORT', String(port)); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="page.html"', 'content-length': String(h.length) }); res.end(h); return }
    if (u.pathname === '/prog.command') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="prog.command"' }); res.end('#!/bin/sh\necho hi\n'); return }
    res.statusCode = 404; res.end()
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('download: progress, done, open in browser, show in folder, persisted list', async ({ page, env }) => {
  test.setTimeout(180_000)
  const dir = mkdtempSync(join(tmpdir(), 'dl-e2e-'))
  const B = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const botId = ((await (await fetch(env.url + '/api/agents', { headers: auth })).json()) as { id: string; name: string }[]).find((b) => b.name === 'Bot 05')!.id
  await env.app.evaluate(({ app, shell }, d: string) => {
    app.setPath('downloads', d)
    const log: string[] = []
    ;(globalThis as any).__shell = log
    ;(shell as any).showItemInFolder = (p: string) => { log.push('reveal ' + p) }
    ;(shell as any).openPath = async (p: string) => { log.push('open ' + p); return '' }
  }, dir)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail [data-id="${botId}"]`).first().click()
  await page.locator('.cs-chat').waitFor()
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+t`)
  await gotoUrl(page, `${B}/?k=dl`)
  const guestOf = (match: string): Promise<number> => env.app.evaluate(async ({ webContents }, m: string) => { for (let i = 0; i < 80; i++) { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && !x.isDestroyed() && x.getURL().includes(m)); if (w) return w.id; await new Promise((r) => setTimeout(r, 250)) } return 0 }, match)
  const g = await guestOf('k=dl')
  expect(g).toBeGreaterThan(0)
  const ev = (id: number, code: string): Promise<any> => env.app.evaluate(({ webContents }, a: { id: number; code: string }) => webContents.fromId(a.id)!.executeJavaScript(a.code, true), { id, code })
  const evq = (id: number, code: string): Promise<any> => ev(id, code).catch(() => '') // a viewer still loading throws: poll again
  const toolbar = page.locator('.stage-item[data-kind="web"]:not(.kept)').getByRole('toolbar', { name: 'Browser' })
  const dlBtn = toolbar.getByRole('button', { name: /^Downloads/ })
  await expect(dlBtn).toBeVisible()

  // 1. the download starts: ring on the button, a progress row in the popover
  await ev(g, `document.getElementById('t').click()`)
  await expect(dlBtn).toHaveAccessibleName(/1 in progress/, { timeout: 10_000 })
  await dlBtn.click()
  const panel = page.getByRole('dialog', { name: 'Downloads' })
  const row = panel.locator('.dl-row', { hasText: 'report.txt' })
  await expect(row).toHaveClass(/progress/)
  await expect(row.getByRole('progressbar')).toBeVisible()
  await expect(row.getByRole('button', { name: /^Cancel/ })).toBeVisible()
  // 2. done
  await expect(row).toHaveClass(/done/, { timeout: 20_000 })
  await expect(row).toContainText('127.0.0.1')
  expect(readFileSync(join(dir, 'report.txt'), 'utf8')).toBe(BODY)

  // 3. open in browser: a viewer tab in its own partition, served by tabsdl://, no network and no file access
  await row.getByRole('button', { name: /in browser$/ }).click()
  const v = await guestOf('tabsdl://')
  expect(v).toBeGreaterThan(0)
  await expect(page.locator('.stage-item[data-kind="dlview"]:not(.kept)')).toBeVisible()
  await expect.poll(() => evq(v, `document.body.innerText`), { timeout: 10_000 }).toContain('hello downloads')
  const probe = await ev(v, `Promise.all([fetch('file:///etc/hosts').then(()=>'reached',()=>'blocked'), fetch('${B}/hit?txt').then(()=>'reached',()=>'blocked'), location.href, document.cookie])`)
  expect(probe.slice(0, 2)).toEqual(['blocked', 'blocked'])
  expect(probe[2]).toMatch(/^tabsdl:\/\/f\//)
  const sameSession = await env.app.evaluate(({ webContents }, a: { v: number; g: number }) => webContents.fromId(a.v)!.session === webContents.fromId(a.g)!.session, { v, g })
  expect(sameSession, 'the viewer does not share the web session').toBe(false)
  expect(await env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.session.getStoragePath(), v), 'in-memory partition').toBeFalsy()

  // 4. HTML: shown as static markup, its script does not run and its image never reaches the network
  await page.getByRole('tab', { name: 'Files' }).click()
  await ev(g, `document.getElementById('h').click()`)
  const hrow = panel.locator('.dl-row', { hasText: 'page.html' })
  await expect(dlBtn).toHaveAccessibleName(/new|in progress/, { timeout: 10_000 }).catch(() => {})
  if (!(await panel.isVisible())) await dlBtn.click()
  await expect(hrow).toHaveClass(/done/, { timeout: 15_000 })
  await hrow.getByRole('button', { name: /in browser$/ }).click()
  await expect.poll(() => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((x) => x.getType() === 'webview' && x.getURL().startsWith('tabsdl://') && /page\.html/.test(x.getURL())).length), { timeout: 10_000 }).toBe(1)
  const hv = await guestOf('page.html')
  // scripts are off in this page (the sandbox CSP), so read it through the debugger, which is not a page script
  const cdp = (expr: string): Promise<string> => env.app.evaluate(async ({ webContents }, a: { id: number; expr: string }) => {
    const wc = webContents.fromId(a.id)!
    try { if (!wc.debugger.isAttached()) wc.debugger.attach('1.3'); const r = await wc.debugger.sendCommand('Runtime.evaluate', { expression: a.expr, returnByValue: true }); return String(r.result?.value ?? '') } catch (e) { return 'ERR ' + (e as Error).message }
  }, { id: hv, expr })
  await expect.poll(() => cdp('document.body.innerText'), { timeout: 10_000 }).toContain('static text')
  expect(await env.app.evaluate(({ webContents }, id: number) => webContents.fromId(id)!.getTitle(), hv)).toBe('plain') // the page's own script would have set SCRIPT-RAN
  await new Promise((r) => setTimeout(r, 800))
  expect(hits.filter((h) => h === '?html' || h === '?txt'), 'nothing in the viewer reached the network').toEqual([])

  await page.getByRole('tab', { name: 'Files' }).click()
  // 5. programs: no "open with default app"; other files: open + show in Finder go through main (stubbed)
  if (!(await panel.isVisible())) await dlBtn.click()
  await ev(g, `document.getElementById('b').click()`)
  const crow = panel.locator('.dl-row', { hasText: 'prog.command' })
  await expect(crow).toHaveClass(/done/, { timeout: 15_000 })
  await crow.getByRole('button', { name: /^More for/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Open with default app' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await row.getByRole('button', { name: /^More for/ }).click()
  await page.getByRole('menuitem', { name: 'Open with default app' }).click()
  await row.getByRole('button', { name: /^More for/ }).click()
  await page.getByRole('menuitem', { name: /^Show in (Finder|folder)$/ }).click()
  await expect.poll(() => env.app.evaluate(() => ((globalThis as any).__shell as string[]).length)).toBeGreaterThanOrEqual(2)
  const shellLog = await env.app.evaluate(() => (globalThis as any).__shell as string[])
  expect(shellLog.some((l) => l.startsWith('open ') && l.endsWith('/report.txt'))).toBe(true)
  expect(shellLog.some((l) => l.startsWith('reveal ') && l.endsWith('/report.txt'))).toBe(true)
  expect(shellLog.some((l) => l.endsWith('prog.command') && l.startsWith('open '))).toBe(false)

  // 6. persisted on disk, and removing a row leaves the file
  const saved = JSON.parse(readFileSync(join(env.root, 'user', 'downloads.json'), 'utf8')) as { items: { name: string; state: string }[] }
  expect(saved.items.filter((i) => i.state === 'done').map((i) => i.name).sort()).toEqual(['page.html', 'prog.command', 'report.txt'])
  if (!(await panel.isVisible())) await dlBtn.click()
  await row.getByRole('button', { name: /^More for/ }).click()
  await page.getByRole('menuitem', { name: 'Remove from list' }).click()
  await expect(row).toHaveCount(0)
  expect(existsSync(join(dir, 'report.txt'))).toBe(true)
  await panel.getByRole('button', { name: 'Clear list' }).click()
  await expect(panel.locator('.dl-row')).toHaveCount(0)
  rmSync(dir, { recursive: true, force: true })
})
