import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SAY_WPM, createQuickShortcut, createSpeaker, filterVoices, mediaAllowed, parseVoices, preferredSayVoice, validateAccelerator, validateVoicePatch, voiceWithDefaults, type ExecFileFn, type SayChild } from '../main/voice'
import { DEFAULT_SETTINGS, DEFAULT_VOICE_SETTINGS, MAX_WPM } from '@boathouse/protocol'

test('voice: voiceModel accepts auto/same/fast only', () => {
  for (const m of ['auto', 'same', 'fast']) assert.deepEqual(validateVoicePatch({ voiceModel: m }), { patch: { voiceModel: m } })
  for (const m of ['slow', '', 1, null]) assert.ok('error' in (validateVoicePatch({ voiceModel: m }) as object))
})

test('voice: handsFree is how the mic listens; old speech-to-speech values become always listening', () => {
  assert.deepEqual(validateVoicePatch({ handsFree: 'always' }), { patch: { handsFree: 'always' } })
  for (const t of ['live', 'apple']) assert.deepEqual(validateVoicePatch({ transcriber: t }), { patch: { transcriber: t } })
  assert.ok('error' in (validateVoicePatch({ transcriber: 'whisper' }) as object))
  assert.deepEqual(validateVoicePatch({ handsFree: 'ptt' }), { patch: { handsFree: 'always' } })
  for (const m of ['auto', 's2s', 'pipeline', 'speech-to-speech']) assert.deepEqual(validateVoicePatch({ handsFree: m }), { patch: { handsFree: 'always' } })
  for (const m of ['realtime', '', 1, null]) assert.ok('error' in (validateVoicePatch({ handsFree: m }) as object))
  assert.equal(voiceWithDefaults({ handsFree: 's2s' }).handsFree, 'always')
  assert.equal(voiceWithDefaults({}).handsFree, 'always')
})

test('voice: talkMode is the pipeline; a stored realtime value is read as standard', () => {
  assert.deepEqual(validateVoicePatch({ talkMode: 'standard' }), { patch: { talkMode: 'standard' } })
  assert.deepEqual(validateVoicePatch({ talkMode: 'realtime' }), { patch: { talkMode: 'standard' } })
  for (const m of ['fast', '', 1, null]) assert.ok('error' in (validateVoicePatch({ talkMode: m }) as object))
  assert.equal(voiceWithDefaults({ talkMode: 'realtime' }).talkMode, 'standard')
})

test('validateAccelerator', () => {
  for (const ok of ['Alt+Space', 'CommandOrControl+Shift+K', 'Option+Space', 'Ctrl+Alt+F5']) assert.equal(validateAccelerator(ok).ok, true, ok)
  for (const bad of ['Space', 'K', 'Shift+K', 'Alt', 'Alt+Shift', 'Alt+', '', 'Hyper+K']) assert.equal(validateAccelerator(bad).ok, false, bad)
  for (const stop of ['CommandOrControl+Alt+Shift+.', 'Cmd+Option+Shift+.', 'control+shift+alt+.', 'CmdOrCtrl+Shift+Alt+.', 'Ctrl+Alt+Shift+.']) {
    const r = validateAccelerator(stop)
    assert.equal(r.ok, false, stop)
    assert.match((r as { error: string }).error, /Stop all/)
  }
  assert.equal(validateAccelerator('CommandOrControl+Alt+Shift+,').ok, true)
})

function fakeGs(taken: string[] = []) {
  const bound = new Map<string, () => void>()
  return {
    bound,
    register: (a: string, cb: () => void) => { if (taken.includes(a)) return false; bound.set(a, cb); return true },
    unregister: (a: string) => void bound.delete(a),
  }
}

test('quick shortcut: success, conflict keeps previous, change unregisters only the old one', () => {
  const gs = fakeGs(['Alt+Q'])
  gs.bound.set('CommandOrControl+Alt+Shift+.', () => {}) // the stop-all chord belongs to index.ts
  let fired = 0
  const q = createQuickShortcut(gs, () => fired++)
  assert.deepEqual(q.register('Alt+Space'), { ok: true })
  gs.bound.get('Alt+Space')!()
  assert.equal(fired, 1)
  assert.deepEqual(q.register('Alt+Q'), { ok: false, error: 'in use' })
  assert.equal(q.current, 'Alt+Space')
  assert.ok(gs.bound.has('Alt+Space'))
  assert.equal(q.register('CommandOrControl+Alt+Shift+.').ok, false)
  assert.deepEqual(q.register('Alt+W'), { ok: true })
  assert.deepEqual([...gs.bound.keys()].sort(), ['Alt+W', 'CommandOrControl+Alt+Shift+.'])
  q.release()
  assert.deepEqual([...gs.bound.keys()], ['CommandOrControl+Alt+Shift+.'])
})

test('mediaAllowed: audio only, own windows, main frame at the app origin, clipboard stays', () => {
  const ids = new Set([1, 2])
  const req = (mediaTypes: string[] | undefined, extra: object = {}) => ({ mediaTypes, requestingUrl: 'file:///app/index.html', isMainFrame: true, ...extra })
  assert.equal(mediaAllowed('media', 1, req(['audio']), ids), true)
  assert.equal(mediaAllowed('media', 2, req(['audio']), ids), true)
  assert.equal(mediaAllowed('media', 1, { mediaType: 'audio', requestingUrl: 'file:///app/index.html', isMainFrame: true }, ids), true) // check handler shape
  assert.equal(mediaAllowed('media', 1, req(['video']), ids), false)
  assert.equal(mediaAllowed('media', 1, req(['audio', 'video']), ids), false)
  assert.equal(mediaAllowed('media', 1, req([]), ids), false)
  assert.equal(mediaAllowed('media', 1, req(undefined), ids), false)
  assert.equal(mediaAllowed('media', 9, req(['audio']), ids), false)
  assert.equal(mediaAllowed('media', null, req(['audio']), ids), false)
  // canvas: frames, sub-frames and remote content in our window never get the mic
  assert.equal(mediaAllowed('media', 1, req(['audio'], { requestingUrl: 'canvas://c/abc/1', isMainFrame: false }), ids), false)
  assert.equal(mediaAllowed('media', 1, req(['audio'], { isMainFrame: false }), ids), false)
  assert.equal(mediaAllowed('media', 1, req(['audio'], { requestingUrl: 'https://evil.example/' }), ids), false)
  assert.equal(mediaAllowed('media', 1, req(['audio'], { requestingUrl: 'http://localhost:5173/' }), ids, 'http://localhost:5173'), true)
  assert.equal(mediaAllowed('media', 1, req(['audio'], { requestingUrl: 'http://localhost:9999/' }), ids, 'http://localhost:5173'), false)
  assert.equal(mediaAllowed('clipboard-sanitized-write', null, undefined, ids), true)
  for (const p of ['geolocation', 'notifications', 'display-capture', 'clipboard-read', 'midi']) assert.equal(mediaAllowed(p, 1, req(['audio']), ids), false, p)
})

const VOICE_LIST = `Alex                en_US    # Most people recognize me by my voice.
Eddy (English (US)) en_US    # Hello! My name is Eddy.
Amelie              fr_CA    # Bonjour!
Kyoko               ja_JP    # Konnichiwa
`

interface Call { file: string; args: string[]; stdin?: string; killed: boolean; finish: (err?: Error | null) => void }
function fakeExec(calls: Call[]): ExecFileFn {
  return (file, args, cb) => {
    if (args[0] === '-v' && args[1] === '?') { queueMicrotask(() => cb(null, VOICE_LIST)); return { stdin: null, kill() {} } }
    const call: Call = { file, args, killed: false, finish: (err = null) => cb(err, '') }
    calls.push(call)
    const child: SayChild = {
      stdin: { end: (d: string) => { call.stdin = d } },
      kill: () => { call.killed = true; queueMicrotask(() => call.finish(new Error('killed'))) },
    }
    return child
  }
}
const speaker = (calls: Call[], voice?: string) => createSpeaker({ execFile: fakeExec(calls), getVoice: () => voice, locale: 'en-US', platform: 'darwin' })

test('parseVoices / filterVoices', () => {
  const v = parseVoices(VOICE_LIST)
  assert.deepEqual(v.map((x) => x.name), ['Alex', 'Eddy (English (US))', 'Amelie', 'Kyoko'])
  assert.deepEqual(filterVoices(v, 'fr-CA').map((x) => x.name), ['Alex', 'Eddy (English (US))', 'Amelie'])
  assert.equal(filterVoices(Array.from({ length: 60 }, () => ({ name: 'a', lang: 'en_US' })), 'en').length, 40)
})

test('say: text on stdin, never argv; allowlisted voice only', async () => {
  const calls: Call[] = []
  const s = speaker(calls, 'Alex')
  const p = s.say('-v evil; rm -rf')
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(calls[0].file, '/usr/bin/say')
  assert.deepEqual(calls[0].args, ['-v', 'Alex', '-r', String(SAY_WPM), '-f', '-'])
  assert.equal(calls[0].stdin, '-v evil; rm -rf')
  calls[0].finish()
  await p // resolves on normal exit

  const calls2: Call[] = []
  const s2 = speaker(calls2, '../../bin/sh')
  const p2 = s2.say('hi')
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(calls2[0].args, ['-r', String(SAY_WPM), '-f', '-'], 'unknown voice dropped')
  calls2[0].finish()
  await p2
})

test('say: with no voice saved, prefer Samantha when it is installed', () => {
  assert.equal(preferredSayVoice(['Alex', 'Samantha'], undefined), 'Samantha')
  assert.equal(preferredSayVoice(['Alex'], undefined), undefined)
  assert.equal(preferredSayVoice(['Alex', 'Samantha'], 'Alex'), 'Alex')
  assert.equal(preferredSayVoice(['Samantha'], 'Nope'), undefined)
})
test('say: markdown is spoken as prose', async () => {
  const calls: Call[] = []
  const s = speaker(calls)
  const p = s.say('**hello** `there`')
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(calls[0].stdin, 'hello there')
  calls[0].finish()
  await p
})

test('say: a second call kills the first; stopSaying kills and resolves', async () => {
  const calls: Call[] = []
  const s = speaker(calls)
  const first = s.say('one')
  await new Promise((r) => setTimeout(r, 5))
  const second = s.say('two')
  await first // resolved because it was killed
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(calls[0].killed, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].killed, false)
  s.stop()
  await second
  assert.equal(calls[1].killed, true)
  await s.say('   ') // blank: nothing spawned
  assert.equal(calls.length, 2)
})

test('say: exec failure still resolves; non-darwin is a no-op', async () => {
  const calls: Call[] = []
  const s = speaker(calls)
  const p = s.say('x')
  await new Promise((r) => setTimeout(r, 5))
  calls[0].finish(new Error('boom'))
  await p
  const off = createSpeaker({ execFile: fakeExec(calls), getVoice: () => undefined, platform: 'linux' })
  await off.say('x')
  assert.deepEqual(await off.listVoices(), [])
  assert.equal(calls.length, 1)
})

test('say: stopSaying while the voice list is still loading means it never starts', async () => {
  const calls: Call[] = []
  const s = speaker(calls, 'Alex')
  const p = s.say('hello') // awaits the voice list
  s.stop() // barge-in lands before the process exists
  await p
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(calls.length, 0)
})

test('voice patch validation', () => {
  assert.deepEqual(voiceWithDefaults(undefined), { shortcut: 'Alt+Space', pttShortcut: 'Control+Option+Space', talk: false, engine: 'openai', openaiVoice: 'alloy', vadSilenceMs: 500, voiceModel: 'auto', talkMode: 'standard', stt: 'auto', transcriber: 'live', tts: 'auto', wake: false, handsFree: 'always', speechWpm: 190 })
  assert.equal(voiceWithDefaults({ talk: 'yes', vadSilenceMs: 5, engine: 'local' }).vadSilenceMs, 500)
  assert.deepEqual(validateVoicePatch({ vadSilenceMs: 300, talk: true }), { patch: { vadSilenceMs: 300, talk: true } })
  for (const bad of [{ vadSilenceMs: 299 }, { vadSilenceMs: 2001 }, { vadSilenceMs: 700.5 }, { engine: 'cloud' }, { talk: 1 }, { shortcut: 'K' }, { sayVoice: '$(id)' }, { nope: 1 }, null, []])
    assert.ok('error' in validateVoicePatch(bad), JSON.stringify(bad))
})

test('local settings: defaults, 0600, invalid patch rejected, rejected shortcut persists nothing', async () => {
  process.env.BOATHOUSE_DATA_ROOT = mkdtempSync(join(tmpdir(), 'voice-ls-'))
  const ls = await import('../main/local-settings')
  assert.equal(ls.getVoice().shortcut, 'Alt+Space')
  const bad = ls.setVoice({ vadSilenceMs: 10 })
  assert.equal(bad.ok, false)
  assert.equal(ls.getVoice().vadSilenceMs, 500)
  const r = ls.setVoice({ talk: true, sayVoice: 'Alex' })
  assert.ok(r.ok && r.settings.talk && r.settings.sayVoice === 'Alex')
  assert.equal(statSync(join(process.env.BOATHOUSE_DATA_ROOT, 'settings.json')).mode & 0o777, 0o600)
  const conflict = ls.setVoice({ shortcut: 'Alt+Q', talk: false }, () => ({ ok: false, error: 'in use' }))
  assert.deepEqual(conflict, { ok: false, error: 'That shortcut is in use' })
  assert.equal(ls.getVoice().talk, true)
  assert.equal(ls.getVoice().shortcut, 'Alt+Space')
  ls.setDevMode(true)
  assert.equal(ls.getVoice().sayVoice, 'Alex', 'other writers keep voice')
  assert.equal(ls.setVoice({ sayVoice: '' }).ok, true)
  assert.equal(ls.getVoice().sayVoice, undefined)
})

test('local settings: legacy advancedMode key is read, then replaced by devMode on write', async () => {
  process.env.BOATHOUSE_DATA_ROOT = mkdtempSync(join(tmpdir(), 'devmode-ls-'))
  writeFileSync(join(process.env.BOATHOUSE_DATA_ROOT, 'settings.json'), JSON.stringify({ advancedMode: true, halted: true }))
  const ls = await import('../main/local-settings')
  assert.equal(ls.getDevMode(), true)
  ls.setDevMode(false)
  const saved = JSON.parse(readFileSync(join(process.env.BOATHOUSE_DATA_ROOT, 'settings.json'), 'utf8'))
  assert.deepEqual(saved, { halted: true, devMode: false })
  assert.equal(ls.getDevMode(), false)
})

test('settings defaults: webhooks on, voice 190 wpm, faster top speed, hands-free always', () => {
  assert.equal(DEFAULT_SETTINGS.allowWebhooks, true)
  assert.equal(DEFAULT_SETTINGS.quickChecks.enabled, true)
  assert.equal(DEFAULT_SETTINGS.budget.ntfy, true)
  assert.equal(DEFAULT_VOICE_SETTINGS.speechWpm, 190)
  assert.ok(MAX_WPM > 220)
  assert.deepEqual(validateVoicePatch({ speechWpm: MAX_WPM }), { patch: { speechWpm: MAX_WPM } })
  assert.ok('error' in (validateVoicePatch({ speechWpm: MAX_WPM + 5 }) as object))
  assert.equal(voiceWithDefaults({ handsFree: 'ptt' }).handsFree, 'always')
})

test('render: say writes WAV to a temp file (text on stdin) and the bytes come back for in-page playback', async () => {
  const calls: Call[] = []
  const files = new Map<string, Uint8Array>()
  const s = createSpeaker({
    execFile: fakeExec(calls), getVoice: () => 'Alex', getWpm: () => 160, locale: 'en-US', platform: 'darwin',
    tmpPath: () => '/tmp/x.wav',
    readAndRemove: async (p) => { const b = files.get(p) ?? null; files.delete(p); return b },
  })
  const p = s.render('Hello there.')
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(calls.length, 1)
  const a = calls[0]!.args
  assert.ok(a.includes('-o') && a[a.indexOf('-o') + 1] === '/tmp/x.wav')
  assert.ok(a.includes('--file-format=WAVE'))
  assert.ok(a.includes('-f') && a[a.indexOf('-f') + 1] === '-')
  assert.ok(!a.includes('Hello there.'))
  assert.equal(calls[0]!.stdin, 'Hello there.')
  files.set('/tmp/x.wav', new Uint8Array([82, 73, 70, 70]))
  calls[0]!.finish(null)
  assert.deepEqual(await p, new Uint8Array([82, 73, 70, 70]))
  assert.equal(files.size, 0)
})

test('render: stop() during rendering returns null; no temp support returns null', async () => {
  const calls: Call[] = []
  const s = createSpeaker({ execFile: fakeExec(calls), getVoice: () => undefined, platform: 'darwin', tmpPath: () => '/tmp/y.wav', readAndRemove: async () => new Uint8Array([1]) })
  const p = s.render('Hi.')
  await new Promise((r) => setTimeout(r, 5))
  s.stop()
  calls[0]?.finish(null)
  assert.equal(await p, null)
  assert.equal(await speaker([]).render('Hi.'), null)
})
