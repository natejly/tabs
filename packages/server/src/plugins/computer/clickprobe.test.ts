import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { findBrowser } from '../files/pdf.js'
import { openCdp, type CdpClient } from './cdp.js'
import { attach, originOf } from './pagemap.js'
import { probeClick, probeFocus } from './password.js'

const chrome = findBrowser()

// One absolutely placed case per box, each its own child of <body> so one case's controls are never another's neighbours.
const CASES: Record<string, string> = {
  formDone: '<form onsubmit="return false"><button id=x>Done</button></form>',
  formBtnTypeButton: '<form><button type=button id=x>Done</button></form>',
  submitInput: '<input type=submit value=Done id=x>',
  divRoleBtn: '<div role=button id=x>Done</div><div contenteditable>hi</div>',
  pointerDiv: '<div id=x style="cursor:pointer" onclick="0">Done</div><textarea></textarea>',
  icon: '<button id=x><svg width=16 height=16></svg></button>',
  spanInSend: '<button aria-label="Send"><span id=x>go</span></button>',
  shadow: '<div id=host></div>',
  frame: '<iframe id=x srcdoc="<button>Hi</button>" width=120 height=40></iframe>',
  editorFrame: '<iframe id=x srcdoc="<body contenteditable>text</body>" width=120 height=40></iframe>',
  mailFrame: '<iframe id=x srcdoc="<body contenteditable>Hi Sam, here is how to sign in to the new portal.</body>" width=120 height=40></iframe>',
  next: '<button id=x>Next</button>',
  link: '<a id=x href="#top">Learn more</a>',
  signin: '<button id=x>Sign in</button>',
  pay: '<button id=x>Pay now</button>',
  ta: '<textarea id=x></textarea>',
  formInput: '<form onsubmit="return false"><input id=x type=text></form>',
  formBtn: '<form onsubmit="return false"><button id=x>Done</button></form>',
  top: '<form onsubmit="return false"><button id=x style="width:20px;height:20px">Done</button></form>',
}
const names = Object.keys(CASES)
const page = (cases: string[], extra = '') =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body style="margin:0">${cases.map((n, i) => `<div style="position:absolute;left:${(i % 5) * 240}px;top:${60 + Math.floor(i / 5) * 90}px" data-case=${n}>${CASES[n]}</div>`).join('')}${extra}<script>
    const sr = document.getElementById('host').attachShadow({ mode: 'open' }); sr.innerHTML = '<form onsubmit="return false"><button id=x>Done</button></form>'
  </script></body>`)}`

async function launch(): Promise<{ cdp: CdpClient; child: ChildProcess; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-clickprobe-'))
  const child = spawn(chrome!, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const w = child.stdio[3] as NodeJS.WritableStream, r = child.stdio[4] as NodeJS.ReadableStream
  const cbs: ((b: Buffer) => void)[] = []
  r.on('data', (b) => cbs.forEach((f) => f(b as Buffer)))
  const cdp = await openCdp({ send: (b) => void w.write(b), onData: (cb) => void cbs.push(cb), onClose: (cb) => void r.on('close', cb), close: () => void w.end() }, { timeoutMs: 120_000 }) // a cold Chrome on a loaded machine
  return { cdp, child, dir }
}
async function open(cdp: CdpClient, url: string): Promise<string> {
  const { targetId } = await cdp.send('Target.createTarget', { url }) as { targetId: string }
  const sid = (await attach(cdp, targetId))!
  for (let i = 0; i < 100; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid) as { result: { value: string } }
    if (r.result.value === 'complete') return sid
    await new Promise((res) => setTimeout(res, 50))
  }
  throw new Error('fixture did not load')
}
/** Kill THAT child by PID, wait for it, then remove its profile (Chrome is still writing until it exits). */
async function stop(b: { cdp: CdpClient; child: ChildProcess; dir: string }): Promise<void> {
  b.cdp.close()
  if (b.child.exitCode === null) { const gone = new Promise((r) => b.child.once('exit', r)); b.child.kill(); await gone }
  try { fs.rmSync(b.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch { /* Chrome's helpers can outlive it by a moment; a leftover temp dir must not fail the test */ }
}
const evalIn = async (cdp: CdpClient, sid: string, expression: string): Promise<unknown> => ((await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, sid)) as { result: { value: unknown } }).result.value

test('clickprobe: Runtime.evaluate with no sessionId on the browser pipe is rejected (why the old probe never fired)', { skip: !chrome && 'no local Chrome' }, async () => {
  const b = await launch()
  try {
    let msg = ''
    await assert.rejects(b.cdp.send('Runtime.evaluate', { expression: '1', returnByValue: true }), (e: Error) => ((msg = e.message), /wasn't found/.test(msg)))
    console.log(`old probe error: ${msg}`)
  } finally { await stop(b) }
})

test('clickprobe: a real Chromium page answers with the right verdict at real screen coordinates', { skip: !chrome && 'no local Chrome' }, async () => {
  const b = await launch()
  try {
    const { cdp } = b
    // A decoy tab covering every pixel with a form button. Once the real fixture opens it is hidden and must not answer.
    await open(cdp, `data:text/html,${encodeURIComponent('<body style="margin:0"><form><button style="position:fixed;inset:0;width:100%;height:100%">Done</button></form>')}`)
    const sid = await open(cdp, page(names))
    assert.equal(await evalIn(cdp, sid, 'document.visibilityState'), 'visible')
    const o = await originOf(cdp, sid)
    assert.ok(o.x > 0 || o.y > 0, 'headless window has a screen origin to map')
    const at = async (name: string, shadow = false): Promise<[number, number]> => {
      const get = shadow ? `document.getElementById('host').shadowRoot.getElementById('x')` : `document.querySelector('[data-case=${name}] #x')`
      const r = await evalIn(cdp, sid, `(() => { const r = ${get}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`) as [number, number]
      return [Math.round(r[0] + o.x), Math.round(r[1] + o.y)]
    }
    const click = async (name: string) => probeClick(cdp, { action: 'left_click', coordinate: await at(name, name === 'shadow') })
    const want: Record<string, string | undefined> = {
      formDone: 'send', formBtnTypeButton: 'send', submitInput: 'send', divRoleBtn: 'send', pointerDiv: 'send', icon: 'send', spanInSend: 'send',
      shadow: 'send', frame: 'send', next: undefined, link: undefined, signin: 'login', pay: 'payment', top: 'send',
    }
    for (const [name, kind] of Object.entries(want)) assert.equal(await click(name), kind, name)

    // The target sits at viewport (0,0); put a plain button exactly where the UN-offset screen point lands. Only the mapping keeps the verdict 'send'.
    const [sx, sy] = await at('top')
    await evalIn(cdp, sid, `(() => { const b = document.createElement('button'); b.id = 'nb'; b.textContent = 'Next'; b.style.cssText = 'position:fixed;left:${sx - 25}px;top:${sy - 10}px;width:50px;height:20px'; document.body.append(b) })()`)
    assert.equal(await evalIn(cdp, sid, `document.elementFromPoint(${sx}, ${sy}).id`), 'nb', 'the neighbour is at the un-offset point')
    assert.equal(await probeClick(cdp, { action: 'left_click', coordinate: [sx, sy] }), 'send')

    // Focus: Enter and Space
    const focus = (id: string) => evalIn(cdp, sid, `document.querySelector('[data-case=${id}] #x').focus()`)
    await focus('ta')
    assert.equal(await probeFocus(cdp, 'enter'), 'send')
    assert.equal(await probeFocus(cdp, 'space'), undefined)
    await focus('formInput')
    assert.equal(await probeFocus(cdp, 'enter'), 'send')
    await focus('formBtn')
    assert.equal(await probeFocus(cdp, 'space'), 'send')
    // In a frame: nothing there is seen, whatever the frame holds
    const inFrame = (id: string, js: string) => evalIn(cdp, sid, `(() => { const f = document.querySelector('[data-case=${id}] #x'); f.focus(); f.contentDocument.${js}.focus() })()`)
    for (const [id, js] of [['frame', "querySelector('button')"], ['editorFrame', 'body'], ['mailFrame', 'body']] as const) {
      await inFrame(id, js)
      assert.deepEqual([await probeFocus(cdp, 'enter'), await probeFocus(cdp, 'space')], ['send', 'send'], id)
      // Every press judged: a space in an editor there is a space like any other. Enter is still asked about, and never refused for the words the editor holds.
      assert.deepEqual([await probeFocus(cdp, 'enter', true), await probeFocus(cdp, 'space', true)], ['send', id === 'frame' ? 'send' : undefined], id)
    }
    await evalIn(cdp, sid, 'document.activeElement.blur()')
    await focus('formBtn')
    await evalIn(cdp, sid, 'document.activeElement.blur()')
    assert.equal(await probeFocus(cdp, 'enter'), undefined)

    // a text input merely clicked is not a send
    assert.equal(await probeClick(cdp, { action: 'left_click', coordinate: await at('ta') }), undefined)
  } finally { await stop(b) }
})

test('probes fail closed once a live browser is reached, and stay silent when there is no page', async () => {
  const stub = (h: (m: string) => unknown): CdpClient => ({ send: async (m) => h(m), close() {} })
  const click = { action: 'left_click', coordinate: [5, 5] }
  const one = { targetInfos: [{ targetId: 't', type: 'page' }] }
  assert.equal(await probeClick(stub(() => { throw new Error('boom') }), click), 'send')
  assert.equal(await probeFocus(stub(() => { throw new Error('boom') }), 'enter'), 'send')
  assert.equal(await probeClick(stub((m) => (m === 'Target.getTargets' ? one : m === 'Target.attachToTarget' ? { sessionId: 's' } : m === 'Runtime.evaluate' ? { result: { value: 'not json' } } : {})), click), 'send')
  assert.equal(await probeClick(stub((m) => (m === 'Target.getTargets' ? one : m === 'Target.attachToTarget' ? {} : {})), click), 'send') // cannot attach
  const live = (m: string) => (m === 'Target.getTargets' ? one : m === 'Target.attachToTarget' ? { sessionId: 's' } : m === 'Runtime.evaluate' ? { result: { value: '' } } : {})
  assert.equal(await probeClick(stub(live), click), undefined) // control: every call works, nothing visible answers
  assert.equal(await probeClick(stub((m) => { if (m === 'Browser.getWindowForTarget') throw new Error('no window'); return live(m) }), click), 'send') // origin unknown
  assert.equal(await probeClick(stub((m) => (m === 'Target.getTargets' ? { targetInfos: [{ targetId: 'w', type: 'service_worker' }] } : {})), click), undefined)
  assert.equal(await probeClick(stub(() => { throw new Error('unused') }), { action: 'left_click' }), undefined) // no coordinate
})
