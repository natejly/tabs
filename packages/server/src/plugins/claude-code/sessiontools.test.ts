import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { CODE_PAGE_BYTES } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { findBrowser } from '../boathouse-browser/binary.js'
import { launcher } from '../boathouse-browser/session.js'
import { canvases } from '../canvas/tools.js'
import { htmlPreviewTool, renderHtml } from '../genui/htmlpreview.js'
import { ORCH_ALL, ORCH_READS, orchTools } from './delegate.js'
import { newRec } from './fakesdk.js'
import { dropTemp, ensureTemp, pageText, readMedia, SECRETS_DIR, tempOf } from './sendmedia.js'
import { callExtra } from './sessiontools.js'
import { events, sessions, type Rec } from './store.js'

const MB = 1024 * 1024
/** A real picture, 64 x 40 (the browser test reads its width); `extra` bytes of a comment chunk make it bigger. */
const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (t: string, d: Buffer): Buffer => { const l = Buffer.alloc(4), c = Buffer.alloc(4), body = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(body)); return Buffer.concat([l, body, c]) }
const png = (): Buffer => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(40, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(40 * (1 + 64 * 3), 90).map((v, i) => (i % 193 ? v : 0)))), chunk('IEND', Buffer.alloc(0))])
}
const PNG = png(), DATA = `data:image/png;base64,${PNG.toString('base64')}`
const big = (bytes: number): Buffer => Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length)])

function rig(over: Partial<Rec> = {}) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'st-')))
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'st-out-')))
  const s = newRec(ctx.agents.ensureMain().id, cwd, over)
  sessions(ctx).put(s); ensureTemp(s.id)
  const tabs: Record<string, unknown>[] = []
  ctx.hub.subscribe((channel: string, data: unknown) => { if (channel === 'stageopen') tabs.push(data as Record<string, unknown>) })
  const call = async (name: string, a: Record<string, unknown>) => { const r = await callExtra(ctx, s, name, a); return { r, text: r.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'), isError: !!r.isError } }
  const pages = () => events(ctx, s.id).flatMap((e) => (e.kind === 'media' ? e.items : [])).filter((i) => i.page)
  const kept = (i = -1) => fs.readFileSync(readMedia(ctx, s.id, pages().at(i)!.id)!.path, 'utf8')
  return { ctx, s, cwd, out, tabs, call, pages, kept, temp: tempOf(s.id), done: () => { dropTemp(s.id); for (const d of [cwd, out]) fs.rmSync(d, { recursive: true, force: true }); cleanup() } }
}

test('html_render puts the pictures a page names inside it: from the session folder and its temp folder, wherever the page uses them', async () => {
  const x = rig()
  try {
    fs.mkdirSync(path.join(x.cwd, 'out')); fs.writeFileSync(path.join(x.cwd, 'out', 'chart.png'), PNG)
    const shot = path.join(x.temp, 'shot.png'); fs.writeFileSync(shot, PNG)
    const r = await x.call('html_render', { title: 'Report', caption: 'The numbers', html: `<!doctype html><h1>Q4</h1><img src="out/chart.png"><img src='${shot}'><div style="background:url(./out/chart.png)"></div><p>after the pictures</p>` })
    assert.ok(!r.isError, r.text)
    assert.match(r.text, /now shown to the owner/); assert.match(r.text, /3 pictures embedded\.$/)
    assert.equal(x.kept(), `<!doctype html><h1>Q4</h1><img src="${DATA}"><img src='${DATA}'><div style="background:url(${DATA})"></div><p>after the pictures</p>`)
    assert.equal(x.pages().length, 1)
    const p = x.pages()[0]!
    assert.deepEqual([p.name, p.kind, p.mime, p.text], ['Report.html', 'text', 'text/plain', 'Q4 after the pictures'], 'still a plain-text media page, and find in thread reads its words')
    assert.equal(canvases(x.ctx).list().length, 0, 'no canvas is made')
  } finally { x.done() }
})

test('a picture named without quotes, in srcset or by an SVG image goes in too, and one that cannot is in the answer', async () => {
  const x = rig()
  try {
    fs.writeFileSync(path.join(x.cwd, 'a.png'), PNG)
    const page = (n: string) => `<svg><image href="${n}" width="9"/></svg><img src=${n}><img srcset="${n} 2x">`
    const r = await x.call('html_render', { html: page('a.png') })
    assert.match(r.text, /3 pictures embedded\.$/); assert.equal(x.kept(), page(DATA))
    for (const [i, html] of ['<svg><image href="gone0.png"/></svg>', '<img src=gone1.png>', '<img srcset="gone2.png 2x">'].entries()) assert.match((await x.call('html_render', { html })).text, new RegExp(`Not embedded, so not shown:\\ngone${i}\\.png: No such file`))
  } finally { x.done() }
})

test('a hostile page does not hold up the server', async () => {
  const x = rig()
  try {
    for (const part of ['url(', '<script', '<img "']) {
      const from = process.cpuUsage()
      const r = await x.call('html_render', { html: part.repeat(Math.floor(200_000 / part.length)) })
      const { user, system } = process.cpuUsage(from)
      assert.ok(!r.isError, r.text); assert.ok(user + system < 1_000_000, `${part} took ${Math.round((user + system) / 1000)} ms`)
    }
    for (const part of ['<a ', '<use href ', '<image href=" ']) { // a picture the page names is read too
      fs.writeFileSync(path.join(x.cwd, 'odd.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${part.repeat(Math.floor(200_000 / part.length))}`)
      const from = process.cpuUsage()
      await x.call('html_render', { html: '<img src="odd.svg">' })
      const { user, system } = process.cpuUsage(from)
      assert.ok(user + system < 1_000_000, `an SVG of ${part} took ${Math.round((user + system) / 1000)} ms`)
    }
    assert.equal(pageText('<h1>Q4</h1><script type="module">let a</script><style media="print">p{}</style>numbers'), 'Q4 numbers')
  } finally { x.done() }
})

test('a page gets a picture only by send_to_owner\'s rules: never a secret, a file outside, a link that leaves, or a file that is not a picture', async () => {
  const x = rig()
  try {
    fs.writeFileSync(path.join(x.out, 'out.png'), PNG)
    fs.symlinkSync(path.join(x.out, 'out.png'), path.join(x.cwd, 'link.png'))
    fs.writeFileSync(path.join(x.cwd, '.env'), 'SECRET=1'); fs.symlinkSync(path.join(x.cwd, '.env'), path.join(x.cwd, 'env.png'))
    fs.writeFileSync(path.join(x.cwd, 'notes.png'), 'private words') // named like one, and is not
    fs.writeFileSync(path.join(x.cwd, 'evil.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"></svg>')
    fs.mkdirSync(path.join(x.temp, SECRETS_DIR)); fs.writeFileSync(path.join(x.temp, SECRETS_DIR, 'k.png'), PNG)
    const names = [path.join(x.out, 'out.png'), `../${path.basename(x.out)}/out.png`, 'link.png', '.env', 'env.png', 'notes.png', 'evil.svg', path.join(x.temp, SECRETS_DIR, 'k.png'), 'gone.png']
    const html = [...names, 'https://example.com/a.png', '//example.com/b.png', 'file:///etc/hosts'].map((n) => `<img src="${n}">`).join('')
    const r = await x.call('html_render', { html })
    assert.ok(!r.isError, r.text)
    assert.equal(x.kept(), html, 'nothing went in')
    const why = (n: string) => r.text.split('\n').find((l) => l.startsWith(`${n}: `)) ?? ''
    for (const n of names.slice(0, 3)) assert.match(why(n), /Outside the session/)
    for (const n of ['.env', 'env.png']) assert.match(why(n), /secret or credential/)
    assert.match(why('notes.png'), /Not a picture/); assert.match(why('evil.svg'), /SVG has scripts/)
    assert.match(why(names[7]!), /a secret the owner typed/); assert.match(why('gone.png'), /No such file/)
    assert.ok(!r.text.includes('embedded.') && !r.text.includes('example.com'), r.text)
  } finally { x.done() }
})

test('a page and its pictures stay under one limit, counted once per use, and a page cannot make the server open files without end', async () => {
  const x = rig()
  try {
    fs.writeFileSync(path.join(x.cwd, 'a.png'), big(4 * MB)); fs.writeFileSync(path.join(x.cwd, 'huge.png'), big(11 * MB)); fs.writeFileSync(path.join(x.cwd, 'small.png'), PNG)
    const r = await x.call('html_render', { html: '<img src="huge.png"><img src="a.png"><img src="a.png"><img src="small.png">' })
    assert.match(r.text, /2 pictures embedded\./); assert.match(r.text, /huge\.png: No room: a page and its pictures may be 10 MB together/); assert.match(r.text, /\na\.png: No room/)
    assert.ok(x.pages()[0]!.size > 5 * MB && x.pages()[0]!.size <= CODE_PAGE_BYTES)
    assert.ok(x.kept().endsWith(`<img src="a.png"><img src="${DATA}">`), 'one that still fits goes in')

    fs.copyFileSync(path.join(x.cwd, 'small.png'), path.join(x.cwd, 'last.png'))
    const many = await x.call('html_render', { html: `${Array.from({ length: 100 }, (_, i) => `<img src="none${i}.png">`).join('')}<img src="last.png">` })
    assert.ok(!many.text.includes('embedded.'), many.text); assert.match(many.text, /and 91 more/)
    assert.ok(x.kept().endsWith('<img src="last.png">'))

    x.ctx.settings.put({ plugins: { 'claude-code': { mediaMaxMb: 1 } } } as never, 'owner') // the owner's own cap still wins when it is lower
    assert.match((await x.call('html_render', { html: '<img src="a.png">' })).text, /may be 1 MB together/)
    assert.ok((await x.call('html_render', { html: 'x'.repeat(MB + 1) })).isError, 'the page as written keeps its own limit')
  } finally { x.done() }
})

test('tab=true opens the page beside the session and still says what was not embedded', async () => {
  const x = rig()
  try {
    const r = await x.call('html_render', { title: 'Dash', html: '<img src="gone.png">', tab: true })
    assert.match(r.text, /gone\.png: No such file/); assert.match(r.text, /opened as a tab beside it/)
    assert.deepEqual(x.tabs.map((t) => [t.kind, t.ref]), [['codeview', `render:${x.s.id}:${x.pages()[0]!.id}`]])
  } finally { x.done() }
})

test('html_preview is the Bot tool, served to a session without a card, with the page\'s pictures in it; it shows the owner nothing', async () => {
  const x = rig()
  const real = launcher.launch
  try {
    const def = orchTools().find((d) => d.name === 'html_preview')!
    assert.ok(def.description.startsWith(htmlPreviewTool.description))
    assert.deepEqual((def.inputSchema as { properties: unknown }).properties, htmlPreviewTool.properties)
    assert.ok(ORCH_ALL.includes('html_preview') && ORCH_READS.includes('html_preview'))

    fs.writeFileSync(path.join(x.cwd, 'chart.png'), PNG)
    let drawn = '', offline: unknown
    launcher.launch = (async (o: { offline?: boolean }) => {
      offline = o.offline
      return {
        cdp: { close() {}, async send(m: string, p?: { html?: string }) {
          if (m === 'Page.setDocumentContent') drawn = p!.html!
          return { targetId: 't', sessionId: 'sid', frameTree: { frame: { id: 'f' } }, result: { value: 'complete' }, data: 'UE5H' }
        } },
        close() {}, onExit() {}, onEvent: () => () => {},
      }
    }) as never
    const r = await x.call('html_preview', { html: '<img src="chart.png"><img src=".env">', width: 100, theme: 'dark' })
    assert.ok(!r.isError, r.text)
    assert.match(r.text, /Rendered at 320px wide\./); assert.match(r.text, /1 picture embedded\./); assert.match(r.text, /\.env: No such file/)
    assert.ok(drawn.includes(`<img src="${DATA}"><img src=".env">`) && drawn.includes('color-scheme:dark'))
    assert.equal(offline, true)
    assert.deepEqual(r.r.content.filter((p) => p.type === 'image'), [{ type: 'image', data: 'UE5H', mimeType: 'image/png' }])
    assert.equal(events(x.ctx, x.s.id).length, 0)
    for (const html of [undefined, ' ', 'x'.repeat(MB + 1)]) assert.ok((await x.call('html_preview', { html })).isError, 'what html_render refuses, the preview refuses')
  } finally { launcher.launch = real; x.done() }
})

test('html_preview for a session on another computer reads no file of this one', async () => {
  const x = rig({ remote: { deviceId: 'd' } } as unknown as Partial<Rec>)
  const real = launcher.launch
  try {
    fs.writeFileSync(path.join(x.cwd, 'chart.png'), PNG)
    launcher.launch = (async () => ({ cdp: { close() {}, async send() { return { targetId: 't', sessionId: 'sid', frameTree: { frame: { id: 'f' } }, result: { value: 'complete' }, data: 'UE5H' } } }, close() {}, onExit() {}, onEvent: () => () => {} })) as never
    const r = await x.call('html_preview', { html: '<img src="chart.png">' })
    assert.match(r.text, /chart\.png: This session runs on another computer/)
  } finally { launcher.launch = real; x.done() }
})

let browser = true
try { findBrowser() } catch { browser = false }
test('html_preview in a real browser: the picture draws and every request is refused', { skip: browser ? false : 'no Chromium here' }, async () => {
  const x = rig(), hits: string[] = []
  const trap = http.createServer((q, r) => { hits.push(q.url ?? ''); r.end('ok') })
  await new Promise<void>((ok) => trap.listen(0, '127.0.0.1', ok))
  try {
    fs.writeFileSync(path.join(x.cwd, 'chart.png'), big(6 * MB))
    const at = `http://127.0.0.1:${(trap.address() as AddressInfo).port}`
    const r = await x.call('html_preview', { html: `<!doctype html><img id="p" src="chart.png"><img src="${at}/img.png"><script>onload=()=>console.error('width '+p.naturalWidth);fetch('${at}/f').then((r)=>console.error('answer '+r.status),()=>console.error('refused'))</script>` })
    assert.ok(!r.isError, r.text)
    assert.match(r.text, /error: width 64/); assert.match(r.text, /error: (refused|answer 403)/)
    assert.deepEqual(hits, [])
    assert.ok(r.r.content.some((p) => p.type === 'image' && p.data.length > 100))
  } finally { trap.close(); x.done() }
})

test('html_preview in a real browser: a frame in the page has WebRTC, and still no name is looked up', { skip: browser ? false : 'no Chromium here' }, async () => {
  // The browser's own network log says what it asked the resolver: a TURN server's name could carry data out in the lookup, before any connection.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-net-')), log = path.join(dir, 'net.json'), bin = path.join(dir, 'browser'), had = process.env.BOATHOUSE_BROWSER_BIN
  fs.writeFileSync(bin, `#!/bin/sh\nexec "${findBrowser()}" --log-net-log="${log}" --net-log-capture-mode=Everything "$@"\n`, { mode: 0o755 })
  try {
    process.env.BOATHOUSE_BROWSER_BIN = bin
    const r = await renderHtml(`<!doctype html><iframe id="f" srcdoc="<p>x</p>"></iframe><script>onload=async()=>{const c=new f.contentWindow.RTCPeerConnection({iceServers:[{urls:'turn:turn-name.invalid:3478?transport=tcp',username:'a',credential:'b'}]});c.createDataChannel('x');await c.setLocalDescription();console.error('asked')}</script>`, { width: 400, dark: false, settle: 2500 })
    assert.deepEqual(r.lines, ['error: asked'])
    // One event to a line, after a first line of constants; the end differs with how the browser quit.
    const [first, ...lines] = fs.readFileSync(log, 'utf8').split('\n')
    const { constants } = JSON.parse(`${first!.replace(/,\s*$/, '')}}`) as { constants: { logEventTypes: Record<string, number> } }
    const type = new Map(Object.entries(constants.logEventTypes).map(([k, v]) => [String(v), k]))
    const seen = lines.filter((l) => l.includes('turn-name.invalid')).map((l) => type.get(/"type":(\d+)\}[\],}]*$/.exec(l)?.[1] ?? '') ?? `unread: ${l}`)
    assert.ok(!seen.some((t) => t.startsWith('unread')), seen.join('\n'))
    assert.ok(seen.some((t) => t.startsWith('HTTP_TRANSACTION')), 'it did try the server, through the proxy that refuses all')
    assert.deepEqual(seen.filter((t) => /^(DNS|HOST_RESOLVER)_/.test(t)), [])
  } finally {
    if (had === undefined) delete process.env.BOATHOUSE_BROWSER_BIN; else process.env.BOATHOUSE_BROWSER_BIN = had
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
