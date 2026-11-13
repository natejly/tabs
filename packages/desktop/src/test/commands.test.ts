import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SKIP_COPY, COMMANDS, composerMode, modePatch, nextComposerMode, findCommand, meetingCommand, matchCommands, modelChoices, parseCommand, pickModel } from '../renderer/src/lib/commands'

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

test('composer mode: precedence plan > skip > auto > normal, cycle keeps Normal reachable, patch is exclusive', () => {
  assert.equal(composerMode(undefined), 'normal')
  assert.equal(composerMode({ autoMode: true }), 'auto')
  assert.equal(composerMode({ planMode: true }), 'plan')
  assert.equal(composerMode({ skipPermissions: true }), 'skip')
  assert.equal(composerMode({ skipPermissions: true, autoMode: true }), 'skip')
  assert.equal(composerMode({ planMode: true, skipPermissions: true, autoMode: true }), 'plan')
  assert.deepEqual((['auto', 'plan', 'skip', 'normal'] as const).map(nextComposerMode), ['plan', 'skip', 'normal', 'auto'])
  assert.deepEqual(modePatch('auto'), { planMode: false, skipPermissions: false, autoMode: true })
  assert.deepEqual(modePatch('plan'), { planMode: true, skipPermissions: false, autoMode: false })
  assert.deepEqual(modePatch('skip'), { planMode: false, skipPermissions: true, autoMode: false })
  assert.deepEqual(modePatch('normal'), { planMode: false, skipPermissions: false, autoMode: false })
})

test('/auto is a listed command and calls env.auto', () => {
  assert.ok(matchCommands('au', false).some((c) => c.name === 'auto'))
  let n = 0
  void findCommand('auto', false)!.run('', { auto: () => { n++ } } as never)
  assert.equal(n, 1)
})

test('P14: the Skip dialog names the four floors and says routines still ask', () => {
  for (const floor of ['sending as you', 'payments', 'force pushes / hard resets', 'saved secrets', 'Routines and background runs still ask']) assert.ok(SKIP_COPY.includes(floor), floor)
})

test('/debate (compare plugin) opens the dialog with the typed prompt', async () => {
  const { commands } = await import('../renderer/src/plugins/compare/slash')
  const { getSetup } = await import('../renderer/src/plugins/compare/store')
  const cmd = commands[0]!
  assert.equal(cmd.name, 'debate')
  assert.ok(cmd.description)
  await cmd.run('  hello there ', { agentId: 'a1' } as never)
  assert.deepEqual(getSetup(), { agentId: 'a1', prompt: 'hello there' })
  await cmd.run('', { agentId: 'a2' } as never)
  assert.deepEqual(getSetup(), { agentId: 'a2', prompt: '' })
})
