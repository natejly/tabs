import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FINISH_MS, MAX_CAPTURE_MS, STATUS_MS, cleanDictation, createDictationController, dictationPrefs, parseActLine, parseMicLine,
  shortcutClash, validateDictationPatch, type ActMsg, type ActReply, type MicEvent,
} from './dictationLogic'

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)) }

function rig(over: { capture?: ActReply | null; did?: ActReply | null; halted?: boolean } = {}) {
  const shown: string[] = []
  const calls: ActMsg[] = []
  const sent: string[] = []
  const closed = { act: 0, stt: 0 }
  const timers: { at: number; fn: () => void; live: boolean }[] = []
  let now = 0
  let micOn: (e: MicEvent) => void = () => {}
  const mics: ((e: MicEvent) => void)[] = []
  let sttExit: () => void = () => {}
  let actExit: () => void = () => {}
  const r = {
    halted: over.halted ?? false,
    capture: over.capture === undefined ? { ok: true } as ActReply : over.capture,
    did: over.did === undefined ? { did: 'pasted' } as ActReply : over.did,
    spawned: { act: 0, stt: 0 },
  }
  const ctl = createDictationController({
    spawnAct: async (onExit) => {
      r.spawned.act++
      actExit = onExit
      return { call: async (m) => { calls.push(m); return m.op === 'capture' ? r.capture : r.did }, close: () => { closed.act++ } }
    },
    spawnStt: async (on, onExit) => {
      r.spawned.stt++
      micOn = on
      mics.push(on)
      sttExit = onExit
      return { send: (k) => { sent.push(k) }, close: () => { closed.stt++ } }
    },
    show: (t) => { shown.push(t) },
    halted: () => r.halted,
    after: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false } },
  })
  const advance = (ms: number) => { now += ms; for (const t of timers.filter((x) => x.live && x.at <= now)) { t.live = false; t.fn() } }
  return { mics, ctl, shown, calls, sent, closed, r, advance, mic: (e: MicEvent) => micOn(e), sttExit: () => sttExit(), actExit: () => actExit(), last: () => shown[shown.length - 1] }
}
const start = async (t: ReturnType<typeof rig>) => { t.ctl.press(); await flush(); t.mic({ t: 'listening' }) }

test('clean table', () => {
  const rows: [string, string][] = [
    ['a\nb', 'a b'], ['a\r\nb', 'a b'], ['a\tb', 'a b'], ['a\u0085b', 'a b'], ['a\u2028b', 'a b'], ['a\u2029b', 'a b'],
    ['a\u001b[31mb', 'a [31mb'], ['hello world\n', 'hello world'], ['  x  ', 'x'], ['rm -rf /\n', 'rm -rf /'], ['\n\n', ''],
  ]
  for (const [i, o] of rows) assert.equal(cleanDictation(i), o, JSON.stringify(i))
  assert.equal(cleanDictation('a'.repeat(30_000)).length, 20_000)
  assert.ok(!/[\p{Cc}\u2028\u2029]/u.test(cleanDictation('x\n\u2028\u0000y\u007f')))
})

test('prefs default off with the default shortcut, patches validate', () => {
  assert.deepEqual(dictationPrefs(undefined), { on: false, shortcut: 'Control+Option+D' })
  assert.deepEqual(dictationPrefs({ on: 'yes', shortcut: 'D' }), { on: false, shortcut: 'Control+Option+D' })
  assert.deepEqual(dictationPrefs({ on: true, shortcut: 'Command+Shift+D' }), { on: true, shortcut: 'Command+Shift+D' })
  assert.deepEqual(validateDictationPatch({ on: true }), { patch: { on: true } })
  for (const bad of [null, [], { on: 1 }, { shortcut: 'D' }, { shortcut: 5 }, { x: 1 }, { shortcut: 'CommandOrControl+Alt+Shift+.' }]) assert.ok('error' in validateDictationPatch(bad), JSON.stringify(bad))
})

test('shortcut collision compares the normalized combination', () => {
  assert.equal(shortcutClash('Control+Option+D', ['Alt+Ctrl+d']), true)
  assert.equal(shortcutClash('Control+Option+D', ['CommandOrControl+Shift+Space', 'Control+Option+Space']), false)
  assert.equal(shortcutClash('Control+Option+D', ['garbage']), false)
})

test('parsers accept the closed vocabulary and nothing else', () => {
  assert.deepEqual(parseMicLine('{"t":"final","text":"hi"}'), { t: 'final', text: 'hi' })
  assert.deepEqual(parseMicLine('{"t":"error","message":"ondevice"}'), { t: 'error', message: 'ondevice' })
  assert.deepEqual(parseMicLine('{"t":"error","message":"speech recognition not allowed"}'), { t: 'error', message: 'speech' })
  assert.deepEqual(parseMicLine('{"t":"error"}'), { t: 'error', message: 'speech' })
  for (const bad of ['', 'x', '[]', '{"t":"partial","text":"a"}', '{"t":"final"}', '{"t":"final","text":1}', '{"t":"exec"}', 'null']) assert.equal(parseMicLine(bad), null, bad)
  assert.deepEqual(parseActLine('{"did":"copied","why":"focus"}'), { did: 'copied', why: 'focus' })
  assert.deepEqual(parseActLine('{"ok":false,"why":"secure"}'), { ok: false, why: 'secure' })
  for (const bad of ['', '{}', '{"ok":false,"why":"x"}', '{"did":"copied"}', '{"did":"copied","why":"x"}', '{"did":"typed"}', '{"ok":"yes"}', '[1]']) assert.equal(parseActLine(bad), null, bad)
})

test('happy path: capture, mic, stop press, finals joined, paste, status clears', async () => {
  const t = rig()
  t.ctl.press()
  await flush()
  assert.deepEqual(t.calls, [{ op: 'capture' }])
  assert.deepEqual(t.sent, ['M'])
  assert.equal(t.shown.includes('Listening'), false, 'Listening only after the helper says so')
  t.mic({ t: 'listening' })
  assert.equal(t.last(), 'Listening')
  t.mic({ t: 'final', text: 'hello' })
  t.ctl.press()
  assert.equal(t.last(), 'Finishing')
  assert.deepEqual(t.sent, ['M', 'C'])
  t.mic({ t: 'final', text: 'there\nfriend' })
  t.mic({ t: 'done' })
  await flush()
  assert.deepEqual(t.calls[1], { op: 'paste', text: 'hello there friend' })
  assert.equal(t.last(), 'Pasted')
  assert.equal(t.ctl.state(), 'idle')
  assert.deepEqual([t.closed.act > 0, t.closed.stt > 0], [true, true])
  t.advance(STATUS_MS)
  assert.equal(t.last(), '')
})

test('each helper answer maps to its status', async () => {
  const rows: [ActReply, string][] = [
    [{ did: 'pasted' }, 'Pasted'], [{ did: 'copied', why: 'focus' }, 'Copied, focus changed'],
    [{ did: 'copied', why: 'layout' }, 'Copied, keyboard layout'], [{ did: 'refused' }, 'Not pasted: secure field'],
  ]
  for (const [did, want] of rows) {
    const t = rig({ did })
    await start(t)
    t.mic({ t: 'final', text: 'x' }); t.ctl.press(); t.mic({ t: 'done' })
    await flush()
    assert.equal(t.last(), want)
  }
})

test('accessibility and secure fields stop before the mic opens', async () => {
  const a = rig({ capture: { ok: false, why: 'accessibility' } })
  a.ctl.press(); await flush()
  assert.equal(a.last(), 'Needs Accessibility')
  assert.equal(a.r.spawned.stt, 0)
  const s = rig({ capture: { ok: false, why: 'secure' } })
  s.ctl.press(); await flush()
  assert.equal(s.last(), 'Not in a password field')
  assert.equal(s.r.spawned.stt, 0)
  assert.deepEqual(s.sent, [])
  assert.equal(s.ctl.state(), 'idle')
})

test('a second press while starting cancels and nothing is inserted', async () => {
  const t = rig()
  t.ctl.press()
  t.ctl.press()
  await flush()
  assert.equal(t.ctl.state(), 'idle')
  assert.equal(t.r.spawned.stt, 0)
  assert.equal(t.calls.filter((c) => c.op !== 'capture').length, 0)
})

test('the time limit copies and never pastes', async () => {
  const t = rig({ did: { did: 'copied', why: 'limit' } })
  await start(t)
  t.mic({ t: 'final', text: 'forgotten toggle' })
  t.advance(MAX_CAPTURE_MS)
  assert.equal(t.last(), 'Finishing')
  assert.deepEqual(t.sent, ['M', 'C'])
  t.mic({ t: 'done' })
  await flush()
  assert.deepEqual(t.calls.map((c) => c.op), ['capture', 'copy'])
  assert.equal(t.last(), 'Time limit, copied')
})

test('watchdog: no done after the stop press cancels without insertion', async () => {
  const t = rig()
  await start(t)
  t.mic({ t: 'final', text: 'x' })
  t.ctl.press()
  t.advance(FINISH_MS)
  assert.equal(t.ctl.state(), 'idle')
  t.mic({ t: 'done' })
  await flush()
  assert.deepEqual(t.calls.map((c) => c.op), ['capture'])
  assert.equal(t.last(), 'Dictation stopped')
})

test('halt during listening and during finishing: nothing is pasted, even after a late done', async () => {
  const l = rig()
  await start(l)
  l.mic({ t: 'final', text: 'secret' })
  l.ctl.cancel()
  l.mic({ t: 'done' })
  await flush()
  assert.deepEqual(l.calls.map((c) => c.op), ['capture'])
  assert.ok(l.closed.act > 0 && l.closed.stt > 0)
  const f = rig()
  await start(f)
  f.mic({ t: 'final', text: 'secret' })
  f.ctl.press()
  f.ctl.cancel()
  f.mic({ t: 'done' })
  await flush()
  assert.deepEqual(f.calls.map((c) => c.op), ['capture'])
  assert.equal(f.ctl.state(), 'idle')
})

test('halted between the stop press and done: no paste', async () => {
  const t = rig()
  await start(t)
  t.mic({ t: 'final', text: 'x' }); t.ctl.press()
  t.r.halted = true
  t.mic({ t: 'done' })
  await flush()
  assert.deepEqual(t.calls.map((c) => c.op), ['capture'])
})

test('helper error and unexpected exit end the dictation without inserting', async () => {
  const e = rig()
  await start(e)
  e.mic({ t: 'final', text: 'x' }); e.mic({ t: 'error', message: 'mic' })
  assert.equal(e.last(), 'Mic not allowed')
  assert.equal(e.ctl.state(), 'idle')
  const x = rig()
  await start(x)
  x.mic({ t: 'final', text: 'x' }); x.sttExit()
  x.mic({ t: 'done' })
  await flush()
  assert.equal(x.ctl.state(), 'idle')
  assert.deepEqual(x.calls.map((c) => c.op), ['capture'])
  const a = rig()
  await start(a)
  a.actExit()
  assert.equal(a.last(), 'Dictation stopped')
})

test('empty transcript pastes nothing', async () => {
  const t = rig()
  await start(t)
  t.mic({ t: 'final', text: ' \n ' }); t.ctl.press(); t.mic({ t: 'done' })
  await flush()
  assert.equal(t.last(), 'Heard nothing')
  assert.deepEqual(t.calls.map((c) => c.op), ['capture'])
})

test('refuses to start while halted or locked, and lock cancels a running capture', async () => {
  const h = rig({ halted: true })
  h.ctl.press(); await flush()
  assert.equal(h.last(), 'Stopped')
  assert.equal(h.r.spawned.act, 0)
  const l = rig()
  l.ctl.setLocked(true)
  l.ctl.press(); await flush()
  assert.equal(l.last(), 'Screen locked')
  assert.equal(l.r.spawned.act, 0)
  l.ctl.setLocked(false)
  await start(l)
  l.ctl.setLocked(true)
  assert.equal(l.ctl.state(), 'idle')
})

test('statuses never contain the transcript', async () => {
  const t = rig()
  await start(t)
  t.mic({ t: 'final', text: 'my password is hunter2' }); t.ctl.press(); t.mic({ t: 'done' })
  await flush()
  assert.ok(t.shown.length > 0 && t.shown.every((s) => !/hunter2|password/.test(s)))
})

test('a press while finishing is ignored', async () => {
  const t = rig()
  await start(t)
  t.ctl.press()
  t.ctl.press()
  assert.deepEqual(t.sent, ['M', 'C'])
  assert.equal(t.ctl.state(), 'finishing')
})

test('late events from a cancelled dictation never touch the next one', async () => {
  const t = rig()
  await start(t)
  t.ctl.cancel()
  await start(t)
  const [a, b] = t.mics
  assert.equal(t.mics.length, 2)
  a!({ t: 'final', text: 'stale' }); a!({ t: 'done' }); a!({ t: 'error', message: 'speech' })
  assert.equal(t.ctl.state(), 'listening')
  assert.equal(t.last(), 'Listening')
  t.ctl.press()
  b!({ t: 'final', text: 'fresh' }); b!({ t: 'done' })
  await flush()
  const paste = t.calls.filter((c) => c.op === 'paste')
  assert.deepEqual(paste, [{ op: 'paste', text: 'fresh' }])
})
