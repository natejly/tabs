// Ref stability, settle and diff, read-back, hidden file inputs and error reporting against a real headless browser and local pages.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import './index.js'
import { ownerTabDenied } from '@boathouse/protocol'
import { findBrowser } from './binary.js'
import { PROBE } from './outline.js'
import * as B from './session.js'
import { browserTool, prepareBrowser } from './tool.js'

let real = true
try { findBrowser() } catch { real = false }
const skip = real ? false : 'no Chrome or Chromium on this computer'

const FORM = `<title>Form</title><h1>Sign up</h1>
<label>Name <input id="n"></label><label>Short <input id="short" maxlength="4"></label>
<label>Password <input id="p" type="password"></label><button type="button" onclick="p.type='text';echo.textContent=p.value">Show password</button><span id="echo"></span>
<label>Country <select id="c"><option>Spain</option><option>Japan</option></select></label>
<label><input type="checkbox" id="ok"> Agree</label>
<button onclick="fetch('/slow?token=abc').then(r=>r.text()).then(t=>out.textContent=t)">Submit</button><p id="out"></p>
<button onclick="void 0">Idle</button>
<button onclick="row.parentElement.innerHTML='<button>Delete B</button>'">Swap row</button>
<div><button id="row">Delete A</button></div>
<button onclick="row.textContent='Delete C'">Recycle row</button>
<button onclick="fetch('/broken?key=sekrit');throw new Error('kaboom in handler')">Break</button>
<button onclick="up.click()">Attach file</button><input type="file" id="up" aria-label="Resume" style="display:none">
<a href="/next">Next page</a>
<iframe src="/frame" title="inner"></iframe>`

let srv: Server, proxy: Server, base = '', ctx: ReturnType<typeof makeCtx>, s: B.Session, profile = ''
before(async () => {
  if (skip) return
  srv = createServer((req, res) => {
    const p = req.url!.split('?')[0]!
    res.setHeader('content-type', 'text/html')
    if (p === '/broken') { res.statusCode = 500; return void res.end('no') }
    if (p === '/slow') return void setTimeout(() => res.end('Saved after a while'), 900)
    res.end(p === '/frame' ? '<button>Delete A</button>' : p === '/next' ? '<title>Second</title><h2>You made it</h2><button>Back home</button>' : FORM)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  // The real guard proxy refuses loopback, so the test browser gets a plain forwarder to its own fixture server.
  proxy = createServer((req, res) => { if (!/^https?:/.test(req.url!)) return void res.end(); req.pipe(request(req.url!, { method: req.method, headers: req.headers }, (up) => { res.writeHead(up.statusCode!, up.headers); up.pipe(res) }).on('error', () => res.destroy())) })
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
  ctx = makeCtx(new FakeClaude([]))
  ctx.ctx.settings.put({ trustedDomains: ['127.0.0.1'] }, 'owner')
  profile = mkdtempSync(join(tmpdir(), 'outline-'))
  const l = await B.launcher.launch({ profile, visible: false, proxyPort: (proxy.address() as AddressInfo).port })
  s = { agentId: 'bot1', l, cdp: l.cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now() }
  B.browsersOf(ctx.ctx).sessions.set('bot1', s)
})
after(() => {
  if (skip) return
  s.l.close(); srv.closeAllConnections(); srv.close(); proxy.closeAllConnections(); proxy.close(); ctx.cleanup()
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 200).unref()
})

const c = () => ({ ctx: ctx.ctx, t: { agent: { id: 'bot1' }, tAgentId: 'bot1', tSessionId: 's' }, turn: { sources: new Set(), tainted: false }, signal: new AbortController().signal, attach() {} }) as any
let calls = 0
const act = async (input: Record<string, unknown>): Promise<string> => {
  calls++
  try { return String(await browserTool.run(await prepareBrowser(c(), input), c())) } catch (e) { return `ERR ${(e as Error).message}` }
}
const open = async () => { const t = await B.tabOf(s); s.snap = undefined; await B.go(s, t.targetId, `${base}/`) }
const refIn = (text: string, what: string) => { const m = new RegExp(`\\[(e\\d+)\\] ${what}`).exec(text); assert.ok(m, `no ${what} in:\n${text}`); return m[1]! }
const sidIn = (text: string) => /snapshotId: (\w+)/.exec(text)![1]!
const page = <T>(js: string) => B.evalIn<T>(s, s.current!, js)

test('a form is filled with one read_page: actions say what changed, refs and snapshotId stay good', { skip }, async () => {
  await open()
  calls = 0
  const read = await act({ action: 'read_page' })
  const snapshotId = sidIn(read)
  const at = (what: string) => ({ snapshotId, ref: refIn(read, what) })
  const name = await act({ action: 'type', ...at('textbox "Name"'), text: 'Ada Lovelace' })
  assert.match(name, /Typed 12 characters into .* The field matches\./)
  assert.doesNotMatch(name, /Ada/, 'typed text is not echoed back')
  const pw = await act({ action: 'type', ...at('textbox "Password"'), text: 'hunter2-secret' })
  assert.match(pw, /The field matches\./)
  assert.doesNotMatch(pw, /hunter2/)
  assert.match(await act({ action: 'select', ...at('combobox "Country"'), text: 'Japan' }), /~ \[e\d+\] combobox "Country" value="Japan"/)
  assert.match(await act({ action: 'click', ...at('checkbox "Agree"') }), /~ \[e\d+\] checkbox "Agree" checked/)
  const sent = await act({ action: 'click', ...at('button "Submit"') })
  assert.match(sent, /The page changed\./)
  assert.match(sent, /\+ text "Saved after a while"/, 'it waited for the request the click started')
  assert.equal(calls, 6)
  assert.match(await act({ action: 'click', ...at('button "Idle"') }), /Nothing changed on the page\./)
  const shown = await act({ action: 'click', ...at('button "Show password"') })
  assert.doesNotMatch(shown + await act({ action: 'read_page' }), /hunter2/, 'a shown password stays out of results')
})

test('a ref to a gone, replaced or relabelled element fails and touches nothing', { skip }, async () => {
  await open()
  const read = await act({ action: 'read_page' })
  const snapshotId = sidIn(read)
  const main = refIn(read, 'button "Delete A"') // the first is the page's own, the iframe's has its own ref
  const framed = /\[(e\d+)\] button "Delete A" \(in iframe/.exec(read)![1]!
  assert.notEqual(main, framed)
  const swapped = await act({ action: 'click', snapshotId, ref: refIn(read, 'button "Swap row"') })
  assert.match(swapped, /\+ \[e\d+\] button "Delete B"/)
  assert.match(swapped, new RegExp(`- \\[${main}\\] button "Delete A"`))
  assert.match(await act({ action: 'click', snapshotId, ref: main }), new RegExp(`^ERR Element ${main} is gone`))
  // the same node with a new label is not the element the Bot chose
  await open()
  const again = await act({ action: 'read_page' })
  const row = refIn(again, 'button "Delete A"')
  await page(`document.getElementById('row').textContent='Delete C'`)
  assert.match(await act({ action: 'click', snapshotId: sidIn(again), ref: row }), new RegExp(`^ERR Element ${row} (changed|is gone)`))
  // a new document voids the snapshotId
  await open()
  assert.match(await act({ action: 'click', snapshotId: sidIn(again), ref: row }), /^ERR /)
})

test('navigation, errors, failed requests, a short field and a hidden file input are all reported', { skip }, async () => {
  await open()
  const read = await act({ action: 'read_page' })
  const snapshotId = sidIn(read)
  assert.match(read, /\[e\d+\] file input "Resume"/)
  const file = refIn(read, 'file input "Resume"')
  assert.equal((await s.cdp.send('DOM.resolveNode', { backendNodeId: s.snap!.refs.get(file)!.backend }, await B.sidOf(s, s.current!)) as any).object.description, 'input#up')
  await B.setFile(s, s.current!, s.snap!.refs.get(file)!.backend, import.meta.filename)
  assert.equal(await page(`document.getElementById('up').files.length`), 1)
  assert.match(await act({ action: 'type', snapshotId, ref: refIn(read, 'textbox "Short"'), text: 'abcdefgh' }), /does NOT match .*holds 4 characters \(limit 4\)/)
  const broke = await act({ action: 'click', snapshotId, ref: refIn(read, 'button "Break"') })
  assert.match(broke, /Page error: .*kaboom in handler/)
  assert.match(broke, /Request failed: GET http:\/\/127\.0\.0\.1:\d+\/broken returned 500/)
  assert.doesNotMatch(broke, /sekrit/)
  const next = await act({ action: 'click', snapshotId, ref: refIn(read, 'link "Next page"') })
  assert.match(next, /Navigated to "Second" /)
  assert.match(next, /text "You made it"/)
  const home = await act({ action: 'click', snapshotId: sidIn(next), ref: refIn(next, 'button "Back home"') })
  assert.match(home, /Nothing changed/, 'the new page\'s refs work without a read_page')
})

test('the page probe is allowed on a tab the owner handed over', () => {
  for (const reset of [true, false]) assert.equal(ownerTabDenied('Runtime.evaluate', { expression: PROBE(reset) }), null)
})
