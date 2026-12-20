import assert from 'node:assert/strict'
import { test } from 'node:test'
import { themeById } from '@boathouse/protocol'
import { appearanceVars, typographyVars } from '../renderer/src/lib/appearance'
import { envLabel } from '../renderer/src/lib/envLabel'
import { isMonospace } from '../renderer/src/lib/fonts'
import { nextAnnouncement, snapshotOf, titleWithStatus } from '../renderer/src/lib/screenReader'
import { clock, setTimeFormat } from '../renderer/src/lib/timeFormat'
import { shownPercent } from '../renderer/src/lib/planBars'

const at = new Date(2026, 0, 5, 15, 4).getTime()

test('typography: defaults emit nothing, picks map to vars, terminal shares the code font unless separate', () => {
  assert.deepEqual(typographyVars({ promptFontSize: 15, codeFontSize: 13, panelAnimationMs: 200, separateFonts: false }), {})
  const v = typographyVars({ codeFontFamily: 'Fira Code', promptFontSize: 18, codeFontSize: 11 })
  assert.equal(v['--mono'], "'Fira Code', monospace")
  assert.equal(v['--term-mono'], v['--mono'])
  assert.equal(v['--prompt-fs'], '18px'); assert.equal(v['--code-fs'], '11px')
  assert.ok(!('--prompt-font' in v))
  const sep = typographyVars({ separateFonts: true, codeFontFamily: 'Menlo', terminalFontFamily: 'Monaco', promptFontFamily: 'Georgia' })
  assert.equal(sep['--term-mono'], "'Monaco', monospace"); assert.equal(sep['--prompt-font'], "'Georgia', sans-serif")
  assert.equal(typographyVars({ panelAnimationMs: 0 })['--dur-panel'], '0.01ms')
})

test('chat and preview width presets', () => {
  const dark = themeById('dark')
  assert.ok(!('--col-w' in appearanceVars({ chatWidth: 'default' }, dark)))
  assert.equal(appearanceVars({ chatWidth: 'full' }, dark)['--col-w'], '100%')
  assert.equal(appearanceVars({ chatWidth: 'wide', htmlPreviewWidth: 'full' }, dark)['--preview-w'], 'calc(100cqw - 32px)')
})

test('time format: 24-hour and 12-hour override the locale', () => {
  assert.match(clock(at, undefined, '24h'), /^15:04$/)
  assert.match(clock(at, undefined, '12h'), /3:04\s?PM/i)
  setTimeFormat('24h'); assert.match(clock(at), /^15:04$/); setTimeFormat('system')
})

test('usage bars: remaining flips the number', () => {
  assert.equal(shownPercent(37, false), 37); assert.equal(shownPercent(37, true), 63); assert.equal(shownPercent(250, true), 0)
})

test('screen reader: status only says status; messages and steps follow the level; history is silent', () => {
  const idle = { status: 'idle' as const, messages: [], step: null }
  const first = nextAnnouncement(null, { ...idle, messages: [{ id: 'old', text: 'Old reply' }] }, 'messages')
  assert.equal(first.text, null)
  const working = { status: 'working' as const, messages: [{ id: 'old', text: 'Old reply' }, { id: 'm1', text: 'I found the file' }], step: 'Reading a file' }
  assert.equal(nextAnnouncement(first.memory, working, 'status').text, 'Working')
  assert.equal(nextAnnouncement(first.memory, working, 'messages').text, 'I found the file. Working')
  assert.equal(nextAnnouncement(first.memory, working, 'everything').text, 'I found the file. Reading a file. Working')
  const done = nextAnnouncement(nextAnnouncement(first.memory, working, 'messages').memory, idle, 'messages')
  assert.equal(done.text, 'Done')
  assert.equal(nextAnnouncement(done.memory, { status: 'approval', messages: [], step: null }, 'status').text, 'Needs approval')
})

test('screen reader: a closing reply is never a message; one the Bot kept working after is', () => {
  const e = (entryId: string, body: object) => ({ entryId, body }) as never
  const turn = [e('u', { kind: 'user_message', text: 'hi' }), e('a', { kind: 'assistant_text', text: 'On it **now**', streaming: false }), e('t', { kind: 'tool_call', name: 'web_fetch', input: {}, status: 'running' }), e('b', { kind: 'assistant_text', text: 'All done', streaming: false })]
  assert.deepEqual(snapshotOf(turn, 'idle').messages, [{ id: 'a', text: 'On it now' }])
})

test('window title leads with the status only when the setting is on', () => {
  assert.equal(titleWithStatus('Ada - Tabs', 'Ada', 'approval', true), 'Needs approval: Ada - Tabs')
  assert.equal(titleWithStatus('Ada - Tabs', 'Ada', 'approval', false), 'Ada - Tabs')
  assert.equal(titleWithStatus('Ada - Tabs', 'Ada', 'idle', true), 'Ada - Tabs')
})

test('font and build checks', () => {
  assert.equal(isMonospace((t) => t.length * 8), true)
  assert.equal(isMonospace((t) => t.length * (t[0] === 'i' ? 4 : 9)), false)
  assert.equal(envLabel('1.0.0', true), 'Dev'); assert.equal(envLabel('1.2.0-nightly.5', false), 'Nightly'); assert.equal(envLabel('1.2.0', false), null)
})
