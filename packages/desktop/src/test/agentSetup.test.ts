import assert from 'node:assert/strict'
import test from 'node:test'
import { agentSteps, enqueueSetup, newlyDetected, nextInstall, openSetupAgent, phaseOf, setupNow, type AgentId, type Phase } from '../renderer/src/components/onboarding/agentSetupLogic'
import { mergeSections } from '../renderer/src/components/onboarding/setupRows'
import type { SetupSection } from '../renderer/src/components/onboarding/sections/types'
import { setupAgentFor } from '../renderer/src/plugins/claude-code/errors'

test('an agent is checked, installed, signed in, ready', () => {
  assert.equal(phaseOf({}), 'wait')
  assert.equal(phaseOf({ installed: false }), 'install')
  assert.equal(phaseOf({ installed: true }), 'signIn')
  assert.equal(phaseOf({ installed: true, signedIn: true }), 'done')
})

test('the numbered steps: paste appears only when the sign-in asks for a code', () => {
  assert.deepEqual(agentSteps('install'), { steps: ['install', 'signIn'], current: 0 })
  assert.deepEqual(agentSteps('signIn'), { steps: ['install', 'signIn'], current: 1 })
  assert.deepEqual(agentSteps('signIn', true), { steps: ['install', 'signIn', 'paste'], current: 2 })
  assert.deepEqual(agentSteps('done', true), { steps: ['install', 'signIn'], current: 2 })
})

test('the queue keeps its order, Set up jumps it, and the first unfinished agent is open', () => {
  const q = enqueueSetup<AgentId>(['codex'], ['claude', 'codex', 'antigravity'])
  assert.deepEqual(q, ['codex', 'claude', 'antigravity'])
  assert.deepEqual(setupNow<AgentId>(q, 'antigravity'), ['antigravity', 'codex', 'claude'])
  assert.equal(openSetupAgent(q, (id) => id !== 'codex'), 'claude')
  assert.equal(openSetupAgent(q, () => false), null)
})

test('installs go one at a time and a failed one waits for Try again', () => {
  const phase = (id: AgentId): Phase => (id === 'codex' ? 'signIn' : 'install')
  const q: AgentId[] = ['codex', 'claude', 'antigravity']
  assert.equal(nextInstall(q, phase, new Set(), false), 'claude')
  assert.equal(nextInstall(q, phase, new Set(), true), undefined)
  assert.equal(nextInstall(q, phase, new Set<AgentId>(['claude']), false), 'antigravity')
})

test('found agents leave out the added ones and those with their own row', () => {
  const found = [{ id: 'cursor', name: 'Cursor' }, { id: 'pi', name: 'Pi' }, { id: 'kiro', name: 'Kiro' }]
  assert.deepEqual(newlyDetected(found, [{ preset: 'kiro' }]).map((f) => f.id), ['pi'])
})

test('plugin rows are listed by order and cannot replace a built-in one', () => {
  const row = (id: string, order: number) => ({ id, order }) as SetupSection
  assert.deepEqual(mergeSections([row('look', 10), row('apps', 40)], [row('sync', 35), row('look', 1), row('sync', 99)]).map((s) => [s.id, s.order]), [['look', 10], ['sync', 35], ['apps', 40]])
})

test('a coding session offers Set up for a missing or signed-out CLI only', () => {
  assert.equal(setupAgentFor({ error: 'Claude Code is not installed.' }), 'claude')
  assert.equal(setupAgentFor({ engine: 'codex', error: 'Not signed in.' }), 'codex')
  assert.equal(setupAgentFor({ engine: 'grok', error: 'Please run grok login: not logged in' }), 'grok')
  assert.equal(setupAgentFor({ engine: 'claude-code', error: 'gh is not installed' }), undefined)
  assert.equal(setupAgentFor({ error: 'rate limit' }), undefined)
  assert.equal(setupAgentFor({ error: 'not logged in', machineId: 'other-mac' }), undefined)
  assert.equal(setupAgentFor({ engine: 'acp', error: 'not signed in' }), undefined)
})
