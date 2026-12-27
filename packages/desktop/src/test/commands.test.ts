import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COMMANDS, findCommand, meetingCommand, matchCommands, modelChoices, parseCommand, pickModel } from '../renderer/src/lib/commands'
import { commands as screenAgent } from '../renderer/src/plugins/screenagent/slash'

test('parseCommand: name, args, case, non-commands', () => {
  assert.deepEqual(parseCommand('/clear'), { name: 'clear', args: '' })
  assert.deepEqual(parseCommand('/Remember likes  tea'), { name: 'remember', args: 'likes  tea' })
  assert.deepEqual(parseCommand('/model default'), { name: 'model', args: 'default' })
  for (const t of ['hello /clear', '/usr/bin/env', '/', '', ' /clear', '/ clear']) assert.equal(parseCommand(t), null, t)
})

test('aliases and advanced filtering', () => {
  assert.equal(findCommand('new', false)?.name, 'clear')
  assert.equal(findCommand('model', false)?.name, 'model')
  assert.equal(findCommand('model', true)?.name, 'model')
  assert.equal(findCommand('nope', true), undefined)
  assert.ok(matchCommands('', false).some((c) => c.name === 'model'))
  assert.equal(findCommand('computer', false)?.name, 'screen') // the Bot's screen is open to everyone; /computer is its old name
  assert.ok(matchCommands('', true).some((c) => c.name === 'model'))
  assert.deepEqual(matchCommands('c', false).map((c) => c.name), ['clear', 'stop', 'screen', 'context'])
  assert.equal(findCommand('code', false), undefined)
  assert.equal(findCommand('edit', false), undefined)
  assert.equal(findCommand('screen', true)?.name, 'screen')
  assert.deepEqual(matchCommands('ne', false).map((c) => c.name), ['clear'])
  assert.deepEqual(matchCommands('zz', true), [])
})

test('a command behind a switch is offered only while the switch is on', (t) => {
  // Plugin commands load through Vite's glob, which node has not got: put this one in by hand.
  const own = COMMANDS.includes(screenAgent[0]!) ? 0 : COMMANDS.push(...screenAgent)
  t.after(() => { if (own) COMMANDS.splice(own - screenAgent.length, screenAgent.length) })
  const on = { plugins: { screenagent: { enabled: true } } }
  for (const off of [undefined, {}, { plugins: {} }, { plugins: { screenagent: {} } }, { plugins: { screenagent: { enabled: false } } }]) {
    assert.equal(findCommand('screenagent', true, off), undefined)
    assert.deepEqual(matchCommands('screena', true, off), [])
  }
  assert.equal(findCommand('screenagent', false, on)?.name, 'screenagent')
  assert.deepEqual(matchCommands('screena', false, on).map((c) => c.name), ['screenagent'])
  assert.equal(findCommand('stop', false)?.name, 'stop') // a command without a switch needs no settings
})

const M = [{ id: 'anthropic:claude-sonnet-5-5', label: 'Sonnet 5.5 · Anthropic' }, { id: 'openai:gpt-x', label: 'GPT X · OpenAI' }]
test('/model choices come only from the provider list', () => {
  assert.deepEqual(modelChoices(M, '').map((m) => m.id), ['default', ...M.map((m) => m.id)])
  assert.deepEqual(modelChoices(M, 'gpt').map((m) => m.id), ['openai:gpt-x'])
  assert.equal(pickModel(M, 'anthropic:claude-sonnet-5-5')?.id, 'anthropic:claude-sonnet-5-5')
  assert.equal(pickModel(M, 'gpt-x')?.id, 'openai:gpt-x')
  assert.equal(pickModel(M, 'made-up'), undefined)
})

test('/meeting decisions', () => {
  const idle = { recording: false, transcriberReady: true }
  assert.deepEqual(meetingCommand('', idle), { kind: 'start', title: '' })
  assert.deepEqual(meetingCommand('  Weekly sync ', idle), { kind: 'start', title: 'Weekly sync' })
  assert.deepEqual(meetingCommand('stop', { ...idle, recording: true }), { kind: 'stop' })
  assert.deepEqual(meetingCommand('STOP', { ...idle, recording: true }), { kind: 'stop' })
  assert.deepEqual(meetingCommand('stop', idle), { kind: 'hint', text: 'No meeting is recording' })
  assert.deepEqual(meetingCommand('', { ...idle, recording: true }), { kind: 'show' })
  assert.deepEqual(meetingCommand('Standup', { ...idle, recording: true }), { kind: 'show' })
  assert.deepEqual(meetingCommand('', { recording: false, transcriberReady: false }), { kind: 'hint', text: 'Set up transcription on the Meetings page' })
  assert.deepEqual(meetingCommand('x', { recording: false, transcriberReady: false, hint: 'Custom' }), { kind: 'hint', text: 'Custom' })
  assert.deepEqual(meetingCommand('x', { recording: false, transcriberReady: null }), { kind: 'start', title: 'x' })
})

test('/meeting is a listed owner command, with a description', () => {
  assert.ok(matchCommands('', false).some((c) => c.name === 'meeting' && c.description))
  assert.equal(parseCommand('/meeting Weekly sync')?.args, 'Weekly sync')
  let got = ''
  void COMMANDS.find((c) => c.name === 'meeting')!.run('Hi', { meeting: (a: string) => { got = a } } as never)
  assert.equal(got, 'Hi')
})

test('/plan passes the remaining text, trimmed, and never reaches the model alone', async () => {
  const got: string[] = []
  const run = (t: string) => { const p = parseCommand(t)!; return findCommand(p.name, false)!.run(p.args, { plan: (x: string) => { got.push(x) } } as never) }
  await run('/plan'); await run('/plan  add dark mode ')
  assert.deepEqual(got, ['', 'add dark mode'])
})

test('permission levels are configured in Settings, not as composer commands', () => {
  for (const name of ['ask', 'review', 'act', 'auto', 'skip']) assert.equal(findCommand(name, false), undefined)
})


test('/btw sends a side note, /cancel is /stop, /clear keeps its aliases, every command has a description', async () => {
  assert.equal(findCommand('cancel', false)?.name, 'stop')
  assert.equal(findCommand('fresh', false)?.name, 'clear')
  const sent: string[] = []
  const run = (t: string) => { const p = parseCommand(t)!; return findCommand(p.name, false)!.run(p.args, { aside: (x: string) => { sent.push(x) } } as never) }
  await run('/btw  the key is in .env '); assert.deepEqual(sent, ['the key is in .env'])
  await assert.rejects(async () => run('/btw'), /Usage: \/btw/)
  assert.equal(sent.length, 1)
  for (const c of COMMANDS) assert.ok(c.description, c.name)
  for (const gone of ['switch-backend', 'backend', 'backends', 'compact']) assert.equal(findCommand(gone, true), undefined)
})
