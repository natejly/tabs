import test from 'node:test'
import assert from 'node:assert/strict'
import { carriedMode, engineShipsItself, COMMIT_PROMPT, PR_PROMPT, promptFor, codeCommands, defaultCodeMode, filterCommands, modeNeedsConfirm, planPrompt, resolveCommand, reviewPrompt, slashQuery, startModeFor, stepOfMode, type EngineCommand } from './index.js'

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
test('command list: built-ins by place, skills for Claude Code and Codex, a taken name is not listed twice', () => {
  const sess = codeCommands('claude-code', 'session', found).map((c) => c.name)
  assert.deepEqual(sess, ['goal', 'compact', 'clear', 'side', 'stop', 'end', 'diff', 'files', 'commit', 'pr', 'model', 'mode', 'plan', 'review', 'usage-limits', 'help', 'ship-it', 'deploy'])
  assert.deepEqual(codeCommands('claude-code', 'start', found).map((c) => c.name), ['model', 'mode', 'plan', 'review', 'usage-limits', 'help', 'ship-it', 'deploy'])
  assert.deepEqual(codeCommands('codex', 'session', found).map((c) => c.name), ['goal', 'compact', 'clear', 'side', 'stop', 'end', 'diff', 'files', 'commit', 'pr', 'model', 'mode', 'plan', 'review', 'usage-limits', 'help', 'ship-it']) // no /compact, no command files; its skills are listed (they insert $name)
})

test('/commit and /pr: Tabs does the git where the worker cannot (Codex), the agent is asked elsewhere; the argument rides along', () => {
  const act = (e: Parameters<typeof codeCommands>[0], n: string) => codeCommands(e, 'session').find((c) => c.name === n)!
  for (const e of ['claude-code', undefined] as const) { assert.equal(act(e, 'commit').action, 'prompt', String(e)); assert.equal(act(e, 'pr').action, 'prompt', String(e)) }
  assert.equal(act('codex', 'commit').action, 'gitCommit'); assert.equal(act('codex', 'pr').action, 'gitPr')
  assert.match(act('codex', 'commit').desc, /Tabs does the git/); assert.match(act('claude-code', 'commit').desc, /Ask the agent/)
  assert.equal(engineShipsItself('codex'), false); assert.equal(engineShipsItself('claude-code'), true)
  assert.equal(promptFor(act('claude-code', 'commit'), 'fix typo'), 'Commit the changes made in this session with exactly this commit message: "fix typo". Stage only the files that belong to this work. Do not push.')
  assert.match(promptFor(act('claude-code', 'pr'), 'Add login'), /exactly this title: "Add login"/)
  assert.equal(resolveCommand('/commit fix typo', codeCommands('codex', 'session'))?.arg, 'fix typo')
})

test('filter: prefix first, then contains; /permissions finds mode', () => {
  const l = codeCommands('claude-code', 'session', found)
  assert.deepEqual(filterCommands(l, 'm').map((c) => c.name), ['model', 'mode', 'compact', 'commit', 'usage-limits'])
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

test('the buttons are gone, so every one is a command: /stop /diff /files act, /commit and /pr expand to a request, /help lists', () => {
  const l = codeCommands('claude-code', 'session', found)
  const act = (n: string) => resolveCommand(`/${n}`, l)?.cmd.action
  assert.deepEqual(['stop', 'end', 'diff', 'files', 'help', 'clear', 'side', 'model', 'mode', 'plan', 'review', 'goal', 'compact'].map(act), ['stop', 'end', 'diff', 'files', 'help', 'clear', 'side', 'model', 'mode', 'plan', 'review', 'goal', 'send'])
  const commit = resolveCommand('/commit only the parser', l)!
  assert.equal(commit.cmd.action, 'prompt'); assert.match(promptFor(commit.cmd, commit.arg), /exactly this commit message: "only the parser"/)
  assert.equal(promptFor(resolveCommand('/pr', l)!.cmd), PR_PROMPT); assert.match(PR_PROMPT, /pull request/)
  assert.ok(l.every((c) => c.desc.trim()), 'one-line description each')
  const start = codeCommands('claude-code', 'start', found).map((c) => c.name)
  for (const n of ['stop', 'diff', 'files', 'commit', 'pr']) assert.ok(!start.includes(n), `/${n} needs a session`)
  assert.ok(start.includes('help') && start.includes('plan'))
})

test('command list: /project and /discard only in a scratch session', () => {
  const names = (o?: { scratch?: boolean }, where: 'session' | 'start' = 'session') => codeCommands('claude-code', where, [], o).map((c) => c.name)
  assert.ok(!names().includes('project') && !names().includes('discard'))
  assert.ok(!names({ scratch: false }).includes('project'))
  assert.ok(names({ scratch: true }).includes('project') && names({ scratch: true }).includes('discard'))
  assert.ok(!names({ scratch: true }, 'start').includes('project'), 'the start page has no session to turn into a project')
  assert.ok(codeCommands('codex', 'session', [], { scratch: true }).some((c) => c.name === 'discard'))
  assert.equal(resolveCommand('/project my-app', codeCommands('claude-code', 'session', [], { scratch: true }))?.arg, 'my-app')
  assert.equal(resolveCommand('/project my-app', codeCommands('claude-code', 'session')), undefined)
})

test('H: a new session never inherits Skip permissions', () => {
  assert.equal(carriedMode('skip'), 'act'); assert.equal(carriedMode('ask'), 'ask'); assert.equal(carriedMode(undefined), undefined)
})
