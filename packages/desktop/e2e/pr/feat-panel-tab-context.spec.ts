import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test'

// "Using this tab": the real extension offers the owner's chat tab to the Bot, which adopts it into the Boathouse group only when it uses it.
// Same harness as chrome-ext.spec.ts (fake websocket broker, temp profile, temp copy of the extension). No click/type here: those need the debugger.
const SRC = fileURLToPath(new URL('../../../../clients/browser-extension/', import.meta.url))
const PAGES: Record<string, string> = {
  '/p/a': '<title>Owner A</title><h1>Owner tab A</h1><button>One</button>',
  '/p/b': '<title>Owner B</title><h1>Owner tab B</h1>',
  '/p/c': '<title>Owner C</title><h1>Owner tab C</h1>',
  '/p/w':'<title>Other window</title><h1>Owner tab in window B</h1>',
  '/p/d': '<title>Owner D</title><h1>Owner tab D</h1>',
}

type Reply = { id: string; ok: boolean; result?: { text?: string; tabId?: number }; error?: string }
type Conn = { send: (o: unknown) => void; close: (code: number) => void }

function wsAccept(req: http.IncomingMessage, socket: Socket, onText: (s: string) => void, onClose: () => void): Conn {
  const key = String(req.headers['sec-websocket-key'])
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`)
  let buf = Buffer.alloc(0)
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d])
    for (;;) {
      if (buf.length < 2) return
      let len = buf[1] & 127, off = 2
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4 } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10 }
      const masked = !!(buf[1] & 128)
      if (buf.length < off + (masked ? 4 : 0) + len) return
      const mask = masked ? buf.subarray(off, off + 4) : null
      const payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), off + (masked ? 4 : 0) + len))
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
      const op = buf[0] & 15
      buf = buf.subarray(off + (masked ? 4 : 0) + len)
      if (op === 1) onText(payload.toString())
      else if (op === 8) { socket.end(); return }
    }
  })
  socket.on('close', onClose)
  socket.on('error', () => {})
  const frame = (op: number, body: Buffer) => Buffer.concat([Buffer.from([0x80 | op, body.length < 126 ? body.length : 126, ...(body.length < 126 ? [] : [body.length >> 8, body.length & 255])]), body])
  return {
    send: (o) => socket.write(frame(1, Buffer.from(JSON.stringify(o)))),
    close: (code) => { const b = Buffer.alloc(2); b.writeUInt16BE(code); socket.write(frame(8, b)); socket.end() },
  }
}

test.describe.serial('panel tab context (headless Chromium, fake broker)', () => {
  let srv: http.Server, port = 0, tmp = '', ctx: BrowserContext | undefined, sw: Worker, panel: Page
  let cur: Conn | null = null, seq = 0
  const pending = new Map<string, (r: Reply) => void>()
  const base = () => `http://localhost:${port}`
  const cmd = (c: string, args: Record<string, unknown> = {}, ms = 20_000) => new Promise<Reply>((resolve, reject) => {
    if (!cur) return reject(new Error('extension not connected'))
    const id = 's' + ++seq
    const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout: ' + c)) }, ms)
    pending.set(id, (r) => { clearTimeout(t); resolve(r) })
    cur.send({ id, cmd: c, args })
  })
  // A normal tab the owner is on: not in the group. Returns its Chrome tab id.
  const ownerTab = async (path: string) => {
    await panel.bringToFront() // a tab opened from a group tab would join the group as a page-opened tab; the owner's tabs are not
    const p = await ctx!.newPage()
    await p.goto(base() + path)
    return sw.evaluate(async (url) => (await (globalThis as any).chrome.tabs.query({ url })).at(0).id as number, base() + path)
  }
  const groupOf = (id: number) => sw.evaluate(async (i) => {
    const c = (globalThis as any).chrome
    const t = await c.tabs.get(i)
    return t.groupId === -1 ? null : (await c.tabGroups.get(t.groupId)).title as string
  }, id)
  // The side panel page is an extension page: the same sender the real panel has.
  const fromPanel = (msg: Record<string, unknown>) => panel.evaluate((m) => (globalThis as any).chrome.runtime.sendMessage(m) as Promise<{ ok: boolean; message: string }>, msg)

  test.beforeAll(async ({}, info) => {
    test.skip(info.project.name !== 'small-light', 'one run is enough: the extension does not depend on the Electron size/theme projects')
    srv = http.createServer((req, res) => {
      const path = (req.url || '').split('?')[0]
      if (req.method === 'POST' && path.startsWith('/api/chromectl/pair')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ token: 'tok', deviceToken: 'dev' })) }
      if (PAGES[path]) { res.setHeader('content-type', 'text/html'); return res.end(PAGES[path]) }
      res.statusCode = 404; res.end('not found')
    })
    srv.on('upgrade', (req, socket: Socket) => {
      let me: Conn | null = null
      me = wsAccept(req, socket, (raw) => {
        const m = JSON.parse(raw)
        if (m.type === 'hello') { if (m.token !== 'tok') return me!.close(4401); cur?.close(4000); cur = me; return }
        if (m.type === 'ping' || m.type === 'state') return
        const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m) }
      }, () => { if (cur === me) cur = null })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    port = (srv.address() as AddressInfo).port

    tmp = mkdtempSync(join(tmpdir(), 'bh-tabctx-e2e-'))
    const ext = join(tmp, 'ext')
    cpSync(SRC, ext, { recursive: true })
    writeFileSync(join(ext, 'control.js'), readFileSync(join(ext, 'control.js'), 'utf8').replaceAll('http://localhost:4000', base()))
    const mf = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'))
    mf.permissions.push(...mf.optional_permissions); delete mf.optional_permissions
    mf.host_permissions.push('<all_urls>'); delete mf.optional_host_permissions
    writeFileSync(join(ext, 'manifest.json'), JSON.stringify(mf))
    try {
      ctx = await chromium.launchPersistentContext(join(tmp, 'profile'), { headless: false, ...(process.env.BH_CHROMIUM ? { executablePath: process.env.BH_CHROMIUM } : { channel: 'chromium' }), args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-first-run'], ignoreDefaultArgs: ['--disable-extensions'] })
    } catch (e) {
      test.skip(true, 'Chromium with extension support is not available here: ' + String(e).split('\n')[0])
    }
    sw = ctx!.serviceWorkers()[0] ?? (await ctx!.waitForEvent('serviceworker', { timeout: 15_000 }))
    await expect.poll(() => !!cur, { timeout: 20_000 }).toBe(true)
    panel = await ctx!.newPage()
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`)
  })
  test.afterAll(async () => {
    await ctx?.close().catch(() => {})
    srv?.close()
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  test('an un-offered tab is refused; an offered one is listed, read, and joins the Boathouse group on first use', async () => {
    const a = await ownerTab('/p/a')
    const refused = await cmd('read_page', { tabId: a })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/not in the Boathouse group/)
    expect(await groupOf(a)).toBeNull()

    expect(await fromPanel({ type: 'control:offer', tabId: a })).toMatchObject({ ok: true })
    expect(await groupOf(a)).toBeNull() // offered, not moved yet
    const list = await cmd('tabs_list')
    expect(list.result?.text).toContain(`[${a}] "Owner A"`)
    expect(list.result?.text).toMatch(/owner's current tab/)
    expect(await groupOf(a)).toBeNull() // listing does not adopt

    const read = await cmd('read_page', { tabId: a })
    expect(read.error).toBeUndefined()
    expect(read.result?.text).toContain('One')
    expect(await groupOf(a)).toBe('Boathouse')
    expect((await cmd('get_text', { tabId: a })).result?.text).toContain('Owner tab A')
    expect((await cmd('tabs_list')).result?.text).not.toMatch(/owner's current tab/) // now an ordinary group tab
  })

  test('unoffer revokes; an expired offer is refused and dropped; a closed tab drops its offer', async () => {
    const b = await ownerTab('/p/b'), c = await ownerTab('/p/c')
    await fromPanel({ type: 'control:offer', tabId: b })
    await fromPanel({ type: 'control:unoffer', tabId: b })
    expect((await cmd('read_page', { tabId: b })).error).toMatch(/not in the Boathouse group/)

    await fromPanel({ type: 'control:offer', tabId: c })
    const expired = await sw.evaluate((id) => { const g = globalThis as any; return g.eval('offers').set(id, Date.now() - 11 * 60 * 1000).has(id) }, c)
    expect(expired).toBe(true)
    expect((await cmd('read_page', { tabId: c })).error).toMatch(/not in the Boathouse group/)
    expect(await groupOf(c)).toBeNull()
    expect(await sw.evaluate((id) => (globalThis as any).eval('offers').has(id), c)).toBe(false)

    await fromPanel({ type: 'control:offer', tabId: c })
    await sw.evaluate((id) => (globalThis as any).chrome.tabs.remove(id), c)
    await expect.poll(() => sw.evaluate((id) => (globalThis as any).eval('offers').has(id), c)).toBe(false)
  })

  test('a tab dragged out of the group is no longer usable; offers need an ordinary page and control on', async () => {
    const d = await ownerTab('/p/d')
    await fromPanel({ type: 'control:offer', tabId: d })
    expect((await cmd('read_page', { tabId: d })).error).toBeUndefined()
    await sw.evaluate((id) => (globalThis as any).chrome.tabs.ungroup(id), d)
    await expect.poll(async () => (await cmd('read_page', { tabId: d })).error).toMatch(/not in the Boathouse group/) // the owner took it back, and no standing offer re-adopts it

    const ext = await ctx!.newPage()
    await ext.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`)
    const extTab = await sw.evaluate(async (u) => (await (globalThis as any).chrome.tabs.query({ url: u })).at(0).id as number, ext.url())
    expect(await fromPanel({ type: 'control:offer', tabId: extTab })).toMatchObject({ ok: false })
    expect(await fromPanel({ type: 'control:offer', tabId: 'x' })).toMatchObject({ ok: false })

    // Control off: an offer is refused, and nothing is adopted.
    await sw.evaluate(() => (globalThis as any).chrome.storage.local.set({ controlEnabled: false }))
    await expect.poll(async () => (await fromPanel({ type: 'control:offer', tabId: d })).ok).toBe(false)
    await sw.evaluate(() => (globalThis as any).chrome.storage.local.set({ controlEnabled: true }))
    await expect.poll(() => !!cur, { timeout: 20_000 }).toBe(true)
  })

  test('two windows: an offered tab in window B stays in B, gets a Boathouse group there, and both groups resolve', async () => {
    const inA = await cmd('tab_new', { url: base() + '/p/a' }) // makes (or reuses) the Boathouse group in window A
    expect(inA.error).toBeUndefined()
    const idA = inA.result!.tabId!
    const win = (id: number) => sw.evaluate((i) => (globalThis as any).chrome.tabs.get(i).then((t: any) => t.windowId as number), id)
    const winA = await win(idA)
    const wB = await sw.evaluate(async (url) => { const w = await (globalThis as any).chrome.windows.create({ url, focused: false }); return { id: w.id as number, tab: w.tabs[0].id as number } }, base() + '/p/w')
    expect(wB.id).not.toBe(winA)
    await expect.poll(() => sw.evaluate((i) => (globalThis as any).chrome.tabs.get(i).then((t: any) => t.status), wB.tab)).toBe('complete')
    expect(await fromPanel({ type: 'control:offer', tabId: wB.tab })).toMatchObject({ ok: true })
    const read = await cmd('read_page', { tabId: wB.tab })
    expect(read.error).toBeUndefined()
    expect(await win(wB.tab)).toBe(wB.id) // not yanked into window A
    const groupB = await sw.evaluate(async (i) => { const c = (globalThis as any).chrome; const t = await c.tabs.get(i); const g = await c.tabGroups.get(t.groupId); return { title: g.title as string, windowId: g.windowId as number } }, wB.tab)
    expect(groupB).toEqual({ title: 'Boathouse', windowId: wB.id })
    const list = (await cmd('tabs_list')).result!.text!
    expect(list).toContain(`[${idA}]`)
    expect(list).toContain(`[${wB.tab}]`)
    expect((await cmd('read_page', { tabId: idA })).error).toBeUndefined() // window A's group still resolves
    const seen = await sw.evaluate(async () => ((await (globalThis as any).groupTabs()) as { id: number }[]).map((t) => t.id)) // what Stop, Off and drag-out iterate
    expect(seen).toEqual(expect.arrayContaining([idA, wB.tab]))
    expect(await fromPanel({ type: 'control:stop', on: true })).toMatchObject({ ok: true })
    expect((await cmd('read_page', { tabId: wB.tab })).error).toMatch(/stopped/i)
    expect(await fromPanel({ type: 'control:stop', on: false })).toMatchObject({ ok: true })
    await sw.evaluate((i) => (globalThis as any).chrome.tabs.ungroup(i), wB.tab) // drag-out in window B
    await expect.poll(async () => (await cmd('read_page', { tabId: wB.tab })).error).toMatch(/not in the Boathouse group/)
    expect((await cmd('read_page', { tabId: idA })).error).toBeUndefined()
  })

  test('when Chrome refuses to group the owner tab, the Bot gets a plain error and the tab is untouched', async () => {
    const t = await ownerTab('/p/c')
    await fromPanel({ type: 'control:offer', tabId: t })
    await sw.evaluate(() => { const c = (globalThis as any).chrome; (globalThis as any).__group = c.tabs.group; c.tabs.group = async () => { throw new Error('Tabs cannot be edited right now (user may be dragging a tab).') } })
    const r = await cmd('read_page', { tabId: t })
    await sw.evaluate(() => { (globalThis as any).chrome.tabs.group = (globalThis as any).__group })
    expect(r.error).toBe("Could not use the owner's tab: Tabs cannot be edited right now (user may be dragging a tab).")
    expect(await groupOf(t)).toBeNull()
    const pill = await sw.evaluate((i) => (globalThis as any).chrome.scripting.executeScript({ target: { tabId: i }, func: () => !!(window as any).__bhHost }).then((x: any) => x[0].result), t)
    expect(pill).toBe(false)
  })

  test('the composer chip follows the active tab, toggles, and hides on chrome:// pages', async () => {
    const sp = await ctx!.newPage()
    const errors: string[] = []
    sp.on('pageerror', (e) => errors.push(e.message))
    await sp.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`)
    const active = (url: string) => sp.evaluate(async (u) => {
      const c = (globalThis as any).chrome
      c.tabs.query = async () => [{ id: 5, url: u, title: 'T' }]
      await c.storage.local.set({ poke: Math.random() }) // storage.onChanged redraws the chip
    }, url)
    const chip = sp.locator('#tabChip')
    await active('https://canvas.yale.edu/courses/1')
    await expect(chip).toHaveText('Using this tab · canvas.yale.edu')
    await chip.click()
    await expect(chip).toHaveText('Not using this tab · canvas.yale.edu')
    expect((await sp.evaluate(() => (globalThis as any).chrome.storage.local.get('useTab'))).useTab).toBe(false)
    await chip.click()
    await expect(chip).toHaveText('Using this tab · canvas.yale.edu')
    for (const u of ['chrome://settings', 'file:///etc/hosts', 'https://chromewebstore.google.com/x']) { await active(u); await expect(chip).toBeHidden() }
    await sp.evaluate(() => (globalThis as any).chrome.storage.local.set({ controlEnabled: false }))
    await active('https://canvas.yale.edu/courses/1')
    await expect(chip).toBeHidden() // control off: no chip
    await sp.evaluate(() => (globalThis as any).chrome.storage.local.set({ controlEnabled: true }))
    await expect.poll(() => !!cur, { timeout: 20_000 }).toBe(true)
    expect(errors).toEqual([])
    await sp.close()
  })
})
