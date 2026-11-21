import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test, type BrowserContext, type Worker } from '@playwright/test'

// The real extension (clients/browser-extension) in headless Chromium, talking to a fake Boathouse broker on a random port.
// The copy under test is patched only to (a) point at that port and (b) take its optional permissions up front: Chrome needs a user gesture for them.
// The broker is a hand-rolled websocket server so the spec needs no extra dependency.
const SRC = fileURLToPath(new URL('../../../../clients/browser-extension/', import.meta.url))
const PDF = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 100 Td (Hello PDF) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF')
const PAGES: Record<string, string> = {
  '/p/overlay': '<title>Overlay</title><button onclick="document.title=\'BUTTON CLICKED\'">Subscribe newsletter</button><div style="position:fixed;inset:0;background:#0008;z-index:99">We use cookies <button onclick="this.parentNode.remove()">Accept all</button></div>',
  '/p/blank': '<title>Opener</title><a href="/p/a" target=_blank>open new</a>',
  '/p/ce': '<title>CE</title><div contenteditable=true style="border:1px solid;height:40px">x</div><input value=old>',
  '/p/a': '<title>Page A</title><h1>A</h1><button>One</button>',
  '/p/many': '<title>Many</title>' + Array.from({ length: 450 }, (_, i) => `<button>btn ${i + 1}</button>`).join('\n'),
  '/p/cc': '<title>CC</title><input autocomplete="cc-number" value="4111 1111 1111 1111" name=card><input autocomplete=cc-csc value=123>',
  '/p/pw': '<title>PW</title><input type=text placeholder=user><input type=password placeholder=secretpw>',
  '/p/shadow': '<title>Shadow</title><div id=h></div><script>document.getElementById("h").attachShadow({mode:"open"}).innerHTML="<input type=password placeholder=shadowpw><button>Sign in shadow</button>"</script>',
  '/p/iframe': '<title>Frame</title><iframe src="/p/pw" style="width:400px;height:200px"></iframe><button>outer</button>',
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

test.describe.serial('Chrome extension control (headless Chromium, fake broker)', () => {
  let srv: http.Server, port = 0, tmp = '', ctx: BrowserContext | undefined, sw: Worker
  const hellos: number[] = []
  let sockets = 0, cur: Conn | null = null, seq = 0
  const pending = new Map<string, (r: Reply) => void>()
  const base = () => `http://localhost:${port}`

  const cmd = (c: string, args: Record<string, unknown> = {}, ms = 20_000) => new Promise<Reply>((resolve, reject) => {
    if (!cur) return reject(new Error('extension not connected'))
    const id = 's' + ++seq
    const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout: ' + c)) }, ms)
    pending.set(id, (r) => { clearTimeout(t); resolve(r) })
    cur.send({ id, cmd: c, args })
  })
  const ok = async (c: string, args: Record<string, unknown> = {}) => { const r = await cmd(c, args); expect(r.error, `${c} ${JSON.stringify(args)}`).toBeUndefined(); return r.result! }
  const refOf = (text: string, re: RegExp) => { const m = text.match(re); if (!m) throw new Error(`no ${re} in\n${text.slice(0, 600)}`); return m[1] }

  test.beforeAll(async ({}, info) => {
    test.skip(info.project.name !== 'small-light', 'one run is enough: the extension does not depend on the Electron size/theme projects')
    srv = http.createServer((req, res) => {
      const path = (req.url || '').split('?')[0]
      if (req.method === 'POST' && path.startsWith('/api/chromectl/pair')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ token: 'tok', deviceToken: 'dev' })) }
      if (path === '/p/hello.pdf') { res.setHeader('content-type', 'application/pdf'); return res.end(PDF) }
      if (PAGES[path]) { res.setHeader('content-type', 'text/html'); return res.end(PAGES[path]) }
      res.statusCode = 404; res.end('not found')
    })
    srv.on('upgrade', (req, socket: Socket) => {
      sockets++
      let me: Conn | null = null
      me = wsAccept(req, socket, (raw) => {
        const m = JSON.parse(raw)
        if (m.type === 'hello') { if (m.token !== 'tok') return me!.close(4401); hellos.push(Date.now()); cur?.close(4000); cur = me; return }
        if (m.type === 'ping' || m.type === 'state') return
        const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m) }
      }, () => { if (cur === me) cur = null })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    port = (srv.address() as AddressInfo).port

    tmp = mkdtempSync(join(tmpdir(), 'bh-ext-e2e-'))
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
  })
  test.afterAll(async () => {
    await ctx?.close().catch(() => {})
    srv?.close()
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  test('startup opens one socket and says hello once (B1)', async () => {
    await new Promise((r) => setTimeout(r, 2500))
    expect(sockets).toBe(1)
    expect(hellos.length).toBe(1)
    // forced double connect() must not disturb the live socket
    await sw.evaluate(() => { const g = globalThis as unknown as { connect: () => void }; g.connect(); g.connect() })
    await new Promise((r) => setTimeout(r, 1500))
    expect(sockets).toBe(1)
    expect((await ok('tabs_list')).text).toBeTruthy()
  })

  test('a click under a cover is refused, then works once the cover is gone (B4)', async () => {
    await ok('navigate', { url: base() + '/p/overlay' })
    const page = (await ok('read_page')).text!
    const subscribe = refOf(page, /\[(\d+)\] button "Subscribe newsletter"/)
    const accept = refOf(page, /\[(\d+)\] button "[^"]*Accept all"/)
    const blocked = await cmd('click', { ref: subscribe })
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toMatch(/covered by/)
    expect((await ok('info', { ref: subscribe }) as { target?: { text: string } }).target?.text).toMatch(/cookies|Accept/)
    await ok('click', { ref: accept })
    expect((await ok('click', { ref: subscribe })).text).toMatch(/BUTTON CLICKED/)
  })

  test('type replaces the old value and echoes it (B6)', async () => {
    await ok('navigate', { url: base() + '/p/ce' })
    const page = (await ok('read_page')).text!
    const input = refOf(page, /\[(\d+)\] textbox "" value "old"/)
    expect((await ok('type', { ref: input, text: 'NEW' })).text).toContain('"NEW"')
    expect((await ok('type', { ref: input, text: 'NEW' })).text).toContain('"NEW"') // not NEWNEW
    expect((await ok('type', { ref: input, text: '!', append: true })).text).toContain('"NEW!"')
    const ce = refOf(page, /\[(\d+)\] element "x"/)
    expect((await ok('type', { ref: ce, text: 'Z' })).text).toContain('"Z"')
  })

  test('read_page: 450 buttons are capped at 300 with the true total; query finds past the cap (B7)', async () => {
    await ok('navigate', { url: base() + '/p/many' })
    expect((await ok('read_page')).text).toContain('showing 300 of 450')
    const found = (await ok('read_page', { query: 'btn 449' })).text!
    const ref = refOf(found, /\[(\d+)\] button "btn 449"/)
    expect((await ok('click', { ref })).text).toMatch(/Clicked/)
    expect((await ok('read_page', { offset: 300 })).text).toContain('showing 301-450 of 450')
  })

  test('card fields are hidden; shadow-root and same-origin iframe passwords are visible to read_page (B10, B11)', async () => {
    await ok('navigate', { url: base() + '/p/cc' })
    const cc = (await ok('read_page')).text!
    expect(cc).toContain('[hidden]')
    expect(cc).not.toContain('4111')
    await ok('navigate', { url: base() + '/p/shadow' })
    expect((await ok('read_page')).text).toMatch(/password "shadowpw"/)
    await ok('navigate', { url: base() + '/p/iframe' })
    expect((await ok('read_page')).text).toMatch(/password "secretpw"/)
  })

  test('an unreachable site is reported as a load failure (B16)', async () => {
    const r = await cmd('navigate', { url: 'http://nonexistent.invalid/' })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Could not load/)
  })

  test('a PDF tab says its text is not readable (B16)', async () => {
    await ok('navigate', { url: base() + '/p/hello.pdf' })
    expect((await ok('get_text')).text).toMatch(/PDF/)
    expect((await ok('read_page')).text).toMatch(/not readable/)
  })

  test('a target=_blank click joins the group and is reported (B16)', async () => {
    const opener = await ok('navigate', { url: base() + '/p/blank' })
    const ref = refOf((await ok('read_page')).text!, /\[(\d+)\] link/)
    const r = await ok('click', { ref })
    expect(r.text).toMatch(/new tab opened/)
    expect(r.tabId).not.toBe(opener.tabId)
    expect((await ok('tabs_list')).text).toContain('Page A')
  })

  test('navigate refuses a tab outside the Boathouse group (B9)', async () => {
    const info = () => sw.evaluate(async () => {
      const c = (globalThis as unknown as { chrome: { tabs: { query: (q: object) => Promise<{ id: number; url: string; groupId: number }[]> } } }).chrome
      return (await c.tabs.query({})).find((t) => t.groupId === -1)!
    }) // the blank / onboarding tab Chromium opened itself
    const other = await info()
    const r = await cmd('navigate', { url: base() + '/p/many', tabId: other.id })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/not in the Boathouse group/)
    expect((await info()).url).toBe(other.url)
  })
})
