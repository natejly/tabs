// Evals for the voice flows: fn dictation, wake word, dual replies, the mic toggle, and engine defaults.
// Audio and the network stay mocked; the native helpers are checked as source, never spawned.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_VOICE_SETTINGS } from '@boathouse/protocol'
import { createPttController } from '../main/ptt'
import { heardWake, parseWakeLine } from '../main/wake'
import { pickEngine } from '../renderer/src/lib/speech'
import { createTalkState, talkReduce } from '../renderer/src/lib/talk/machine'
import { dictationEngine, enginesFor, handsFreeButton, replyRoute, shouldPlayTts } from '../renderer/src/lib/voiceRoute'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('fn hold dictates one clip; with a key that clip uses Whisper API, without one whisper.cpp', () => {
  const phases: string[] = []
  const ptt = createPttController({
    onPhase: (p) => phases.push(p),
    register: () => true,
    unregister: () => {},
  })
  ptt.line('READY')
  assert.equal(ptt.mode(), 'fn')
  ptt.line('DOWN')
  ptt.line('DOWN') // a held key does not start a second clip
  ptt.line('UP')
  assert.deepEqual(phases, ['down', 'up'])
  assert.equal(dictationEngine('auto', true, false), 'openai')
  assert.equal(dictationEngine('auto', false, true), 'local')
  assert.equal(dictationEngine('auto', false, false), null)
  const helper = read('../../native/ptt/main.swift')
  assert.match(helper, /options: \.listenOnly/)
  assert.doesNotMatch(helper, /URLSession|AVAudio|api\.openai\.com/)
  assert.match(helper, /CGPreflightListenEventAccess\(\)/)
  assert.ok(helper.indexOf('CGPreflightListenEventAccess()') < helper.indexOf('say("READY")'))
  assert.doesNotMatch(helper, /kAXTrustedCheckOptionPrompt/)
})

test('a voice utterance is one send to the Bot, and the call does not open a speech-to-speech socket', () => {
  const sent = talkReduce(createTalkState(0), { type: 'utterance', text: 'what time is it' })
  assert.equal(sent.actions.filter((a) => a.type === 'send').length, 1)
  const talk = read('../renderer/src/components/TalkProvider.tsx')
  assert.doesNotMatch(talk, /\/api\/voice\/realtime|createSpeechToSpeech|speech-to-speech/)
  assert.match(talk, /voiceTurn\(/)
  assert.doesNotMatch(talk, /sendPrompt/)
  const host = read('../renderer/src/plugins/voice/VoiceHost.tsx')
  assert.match(host, /turn\.origin === 'handsfree'\) return/)
})

test('wake word is Hey Tabby (Boathouse alias), detected on this Mac', () => {
  const swift = read('../../native/wake/main.swift')
  assert.match(swift, /requiresOnDeviceRecognition = true/)
  assert.match(swift, /hey tabby/)
  assert.match(swift, /hey boathouse/)
  assert.equal(heardWake('Hey Tabby'), true)
  assert.match(swift, /hey boat house/)
  assert.match(swift, /Audio never leaves this process/)
  assert.doesNotMatch(swift, /URLSession|api\.openai\.com|wss:\/\//)
  assert.equal(heardWake('Hey Boathouse, what is on today?'), true)
  assert.equal(heardWake('hey boat house'), true)
  assert.equal(heardWake('Hey, Boathouse!'), true)
  assert.equal(heardWake('hey boat'), false)
  assert.equal(heardWake('they boathouse'), false)
  assert.deepEqual(parseWakeLine('WAKE'), { kind: 'wake' })
  assert.deepEqual(parseWakeLine('ARMED'), { kind: 'armed' })
  const input = read('../main/voiceInput.ts')
  assert.match(input, /kind === 'wake'\) send\('voice:wake'/)
  assert.doesNotMatch(input, /fetch\(|api\.openai/)
})

test('fn and wake replies are written and spoken; typing is text unless the owner asked to hear it', () => {
  for (const origin of ['ptt', 'wake'] as const) {
    assert.deepEqual(replyRoute(origin, 'what time is it'), { text: true, speak: true })
    assert.equal(shouldPlayTts(origin, 'what time is it', false), true)
  }
  assert.deepEqual(replyRoute('typed', 'what time is it'), { text: true, speak: false })
  assert.equal(shouldPlayTts('typed', 'what time is it', false), false)
  assert.equal(shouldPlayTts('typed', 'read that out loud', false), true)
  // A hands-free call already speaks. A second player would talk over it.
  assert.equal(shouldPlayTts('wake', 'hi', true), false)
  assert.equal(shouldPlayTts('ptt', 'hi', true), false)
})

test('chat mic toggles hands-free and shows pressed while the call is this chat', () => {
  const off = handsFreeButton(false)
  const on = handsFreeButton(true)
  assert.equal(off.pressed, false)
  assert.equal(off.live, false)
  assert.equal(off.label, 'Hands-free voice')
  assert.equal(on.pressed, true)
  assert.equal(on.live, true)
  assert.match(on.label, /Turn off/)
  const composer = read('../renderer/src/components/Composer.tsx')
  assert.match(composer, /Hands-free voice/)
  assert.match(composer, /aria-pressed=\{hands\.pressed/)
  assert.match(composer, /emit\('talk:toggle', agentId\)/)
  assert.match(composer, /!isCrew && \(/)
  const talk = read('../renderer/src/components/TalkProvider.tsx')
  assert.match(talk, /on\('talk:toggle'/)
  assert.match(talk, /if \(callRef\.current\) end\(\); else void start\(id\)/)
})

test('engine defaults follow the key; a manual pick stays across a re-read and a key change', async () => {
  const auto = { stt: 'auto' as const, tts: 'auto' as const }
  assert.deepEqual(enginesFor(auto, true), { stt: 'openai', tts: 'openai' })
  assert.deepEqual(enginesFor(auto, false), { stt: 'local', tts: 'local' })
  assert.equal(pickEngine({ ...DEFAULT_VOICE_SETTINGS }, true), 'openai')
  assert.equal(pickEngine({ ...DEFAULT_VOICE_SETTINGS }, false), 'local')

  const prev = process.env.BOATHOUSE_DATA_ROOT
  const dir = mkdtempSync(join(tmpdir(), 'voice-eval-'))
  process.env.BOATHOUSE_DATA_ROOT = dir
  try {
    const ls = await import('../main/local-settings')
    assert.equal(ls.getVoice().stt, 'auto')
    assert.equal(ls.getVoice().tts, 'auto')
    const saved = ls.setVoice({ stt: 'local', tts: 'openai' })
    assert.equal(saved.ok, true)
    // Restart: getVoice reads settings.json again.
    assert.equal(ls.getVoice().stt, 'local')
    assert.equal(ls.getVoice().tts, 'openai')
    const file = readFileSync(join(dir, 'settings.json'), 'utf8')
    assert.deepEqual(enginesFor(ls.getVoice(), true), { stt: 'local', tts: 'openai' })
    assert.deepEqual(enginesFor(ls.getVoice(), false), { stt: 'local', tts: 'openai' })
    assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), file)
    // A pinned OpenAI voice with the key removed still says OpenAI in settings. This utterance uses the Mac voice.
    assert.equal(ls.setVoice({ stt: 'openai', tts: 'openai' }).ok, true)
    assert.equal(ls.getVoice().tts, 'openai')
    assert.equal(pickEngine(ls.getVoice(), false), 'local')
    assert.equal(ls.getVoice().tts, 'openai')
  } finally {
    if (prev === undefined) delete process.env.BOATHOUSE_DATA_ROOT
    else process.env.BOATHOUSE_DATA_ROOT = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hands-free without an OpenAI key uses the Mac voice when local dictation is ready', () => {
  const src = read('../renderer/src/components/TalkProvider.tsx')
  const m = /pickEngine\(settings,\s*([^)]+)\)/.exec(src)
  assert.ok(m, 'TalkProvider must choose a speech engine with pickEngine')
  // dictation.available is true for whisper.cpp alone. That must not count as an OpenAI key.
  const passedHasKey = /dictation\.available/.test(m[1]!)
  const heard = pickEngine(DEFAULT_VOICE_SETTINGS, passedHasKey)
  assert.equal(heard, 'local', `pickEngine was given hasKey via \`${m[1]}\`, which is true when only whisper.cpp is ready`)
})
