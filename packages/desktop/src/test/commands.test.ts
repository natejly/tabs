import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SKIP_COPY, COMMANDS, findCommand, meetingCommand, matchCommands, modelChoices, parseCommand, pickModel } from '../renderer/src/lib/commands'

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
  assert.equal(findCommand('computer', false), undefined)
  assert.ok(matchCommands('', true).some((c) => c.name === 'model'))
  assert.deepEqual(matchCommands('c', false).map((c) => c.name), ['clear', 'context'])
  assert.equal(findCommand('computer', false), undefined)
  assert.equal(findCommand('code', false), undefined)
  assert.equal(findCommand('edit', false), undefined)
  assert.equal(findCommand('computer', true)?.name, 'computer')
  assert.deepEqual(matchCommands('ne', false).map((c) => c.name), ['clear'])
  assert.deepEqual(matchCommands('zz', true), [])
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
  assert.deepEqual(meetingCommand('', { recording: false, transcriberReady: false }), { kind: 'hint', text: 'Set up transcription in Settings (Voice)' })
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

test('/ask, /review, /act set the step; /auto and /skip are aliases', () => {
  const got: string[] = []
  const env = { setStep: (x: string) => { got.push(x) } } as never
  for (const n of ['ask', 'review', 'act', 'auto', 'skip']) void findCommand(n, false)!.run('', env)
  assert.deepEqual(got, ['ask', 'review', 'act', 'review', 'act'])
  assert.ok(matchCommands('re', false).some((c) => c.name === 'review'))
})

test('P14: the Skip dialog names the four floors and says routines still ask', () => {
  for (const floor of ['sending as you', 'payments', 'force pushes / hard resets', 'saved secrets', 'Routines and background runs still ask']) assert.ok(SKIP_COPY.includes(floor), floor)
})

