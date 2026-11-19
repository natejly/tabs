import test from 'node:test'
import assert from 'node:assert/strict'
import { multitaskPrompt, codeCommands, defaultCodeMode, filterCommands, modeNeedsConfirm, planPrompt, resolveCommand, reviewPrompt, slashQuery, startModeFor, stepOfMode, type EngineCommand } from './index.js'

test('Skip runs at the Act level; the three steps map to themselves', () => {
  assert.deepEqual((['ask', 'review', 'act', 'skip'] as const).map(stepOfMode), ['ask', 'review', 'act', 'act'])
})

test('start mode: an explicit pick wins, a trusted repo defaults to act, an untrusted one follows the Bot, a deciding engine has none', () => {
  assert.equal(startModeFor('ask', { trusted: true }, false), 'ask')
  assert.equal(startModeFor('skip', undefined, false), 'skip')
  assert.equal(startModeFor(undefined, { trusted: true }, false), 'act')
  assert.equal(startModeFor(undefined, { trusted: false }, false), undefined)
  assert.equal(startModeFor(undefined, undefined, false), undefined)
  assert.equal(startModeFor('act', { trusted: true }, true), undefined)
})

test('start box default: trusted -> act, else the fallback level', () => {
  assert.equal(defaultCodeMode({ trusted: true }, 'ask'), 'act')
  assert.equal(defaultCodeMode({}, 'review'), 'review')
  assert.equal(defaultCodeMode(undefined, 'ask'), 'ask')
})

test('confirm: Skip every time it is turned on, Act only when moving up to it', () => {
  assert.equal(modeNeedsConfirm('ask', 'skip'), true)
  assert.equal(modeNeedsConfirm('act', 'skip'), true)
  assert.equal(modeNeedsConfirm('skip', 'skip'), false)
  assert.equal(modeNeedsConfirm('ask', 'act'), true)
  assert.equal(modeNeedsConfirm('skip', 'act'), false)
  assert.equal(modeNeedsConfirm('skip', 'ask'), false)
})

const found: EngineCommand[] = [
  { name: 'ship-it', desc: 'Ship the branch', source: 'skill', scope: 'repo' },
  { name: 'review', desc: 'dup of a built-in', source: 'command', scope: 'user' },
  { name: 'deploy', desc: 'Deploy', source: 'command', scope: 'user' },
]
test('command list: built-ins by place, engine skills only for Claude Code, a taken name is not listed twice', () => {
  const sess = codeCommands('claude-code', 'session', found).map((c) => c.name)
  assert.deepEqual(sess, ['goal', 'compact', 'clear', 'model', 'mode', 'plan', 'review', 'ship-it', 'deploy'])
  assert.deepEqual(codeCommands('claude-code', 'start', found).map((c) => c.name), ['model', 'mode', 'plan', 'review', 'ship-it', 'deploy'])
  assert.deepEqual(codeCommands('codex', 'session', found).map((c) => c.name), ['goal', 'clear', 'model', 'mode', 'plan', 'review']) // no /compact, no Claude skills
})

test('filter: prefix first, then contains; /permissions finds mode', () => {
  const l = codeCommands('claude-code', 'session', found)
  assert.deepEqual(filterCommands(l, 'm').map((c) => c.name), ['model', 'mode', 'compact'])
  assert.deepEqual(filterCommands(l, '').length, l.length)
  assert.deepEqual(filterCommands(l, 'permissions').map((c) => c.name), ['mode'])
  assert.deepEqual(filterCommands(l, 'zzz'), [])
})

test('slashQuery reads only a lone /word; resolveCommand finds a listed command with its argument', () => {
  assert.equal(slashQuery('/rev'), 'rev'); assert.equal(slashQuery('/'), ''); assert.equal(slashQuery('/a b'), undefined); assert.equal(slashQuery('hi /x'), undefined)
  const l = codeCommands('claude-code', 'session', found)
  assert.deepEqual(resolveCommand('/review auth only', l)?.arg, 'auth only')
  assert.equal(resolveCommand('/permissions', l)?.cmd.name, 'mode')
  assert.equal(resolveCommand('/usr/bin/env', l), undefined)
  assert.equal(resolveCommand('/ship-it v2', l)?.cmd.action, 'send')
  assert.equal(resolveCommand('plain text', l), undefined)
})

test('plan and review prompts carry the focus', () => {
  assert.match(planPrompt('add a cache'), /^Plan first[\s\S]*add a cache$/)
  assert.match(reviewPrompt(), /Review the current changes/)
  assert.match(reviewPrompt('auth'), /focusing on: auth/)
})

test('multitask prompt names the cap, the project and the task', () => {
  const p = multitaskPrompt({ task: ' fix auth and add docs ', repo: 'api', engine: 'Claude Code', model: 'Opus' })
  assert.match(p, /at most 4 at once/); assert.match(p, /Project: api\./); assert.match(p, /Use Claude Code Opus\./); assert.ok(p.endsWith('\n\nfix auth and add docs'))
  assert.match(multitaskPrompt({ task: 'x', scratch: true }), /scratch folder/)
  assert.doesNotMatch(multitaskPrompt({ task: 'x' }), /Project:|Use /)
})
