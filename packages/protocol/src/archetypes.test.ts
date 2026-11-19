import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ARCHETYPES, archetypeAvatar, cleanAvatar, fallbackAvatar, GENERALIST, inferArchetype, randomAvatar } from './index.js'

const infer = (name: string, extra: Partial<Parameters<typeof inferArchetype>[0]> = {}) => inferArchetype({ name, ...extra })

test('required archetypes are inferred from the name', () => {
  const cases: [string, string][] = [['Dev Helper', 'coder'], ['Recruiting', 'recruiter'], ['Inbox Keeper', 'inbox'], ['Researcher', 'researcher'], ['Budget', 'finance'], ['Writer', 'writer'], ['Calendar', 'scheduler'], ['Brand Designer', 'designer'], ['DevOps', 'ops'], ['Brainstorm', 'ideas'], ['Chef', 'chef'], ['Tutor', 'tutor'], ['DJ Playlists', 'music'], ['Support', 'support'], ['Trips', 'travel']]
  for (const [name, id] of cases) assert.equal(infer(name), id, name)
})

test('role, apps and instructions also infer, with name > role > apps > instructions precedence', () => {
  assert.equal(infer('Zed', { role: 'Weekly budget keeper' }), 'finance')
  assert.equal(infer('Zed', { plugins: ['google'] }), 'inbox')
  const wide = ['core', 'memory', 'retrieval', 'web', 'routines', 'agents', 'docs', 'canvas', 'files', 'favicon', 'code', 'notify', 'voice', 'meetings', 'computer', 'google']
  assert.equal(infer('Zed', { plugins: wide }), 'generalist', 'a wide default app list says nothing')
  assert.equal(infer('Zed', { plugins: ['computer'] }), 'coder')
  assert.equal(infer('Zed', { instructions: 'Triage my inbox' }), 'inbox')
  assert.equal(infer('Recruiting', { instructions: 'write code' }), 'recruiter', 'name beats instructions')
  assert.equal(infer('Zed', { plugins: ['google'], instructions: 'track my budget' }), 'inbox', 'apps beat instructions')
  assert.equal(infer('Chef', { plugins: ['google'] }), 'chef', 'name beats apps')
})

test('no signal -> generalist; inference and presets are deterministic', () => {
  assert.equal(infer('Zed'), GENERALIST.id)
  const bot = { id: 'b1', name: 'Zed' }
  assert.deepEqual(archetypeAvatar('generalist', bot), archetypeAvatar('generalist', bot))
  assert.deepEqual(fallbackAvatar(bot), fallbackAvatar(bot))
  assert.equal(archetypeAvatar('nope', bot).archetype, 'generalist')
})

test('every archetype yields a valid, clean spec that names itself', () => {
  for (const a of [...ARCHETYPES, GENERALIST]) {
    const s = archetypeAvatar(a.id, { id: 'x', name: a.label })
    assert.deepEqual(cleanAvatar(s), s, a.id)
    assert.equal(s.archetype, a.id)
    assert.equal(s.expression, 'auto'); assert.equal(s.blush, true)
  }
  assert.equal(archetypeAvatar('coder', { name: 'x' }).prop, 'laptop')
  assert.equal(archetypeAvatar('recruiter', { name: 'x' }).accessory, 'lanyard')
  assert.equal(archetypeAvatar('finance', { name: 'x' }).hat, 'visor')
  assert.equal(archetypeAvatar('inbox', { name: 'x' }).hat, 'headset')
})

test('generalist stays mostly bare; matched archetypes ignore the salt', () => {
  const bare = Array.from({ length: 200 }, (_, i) => archetypeAvatar('generalist', { id: `g${i}`, name: 'Zed' })).filter((s) => s.hat === 'none' && s.prop === 'none').length
  assert.ok(bare > 100, String(bare))
  assert.deepEqual(archetypeAvatar('coder', { id: 'a', name: 'x' }, '1'), archetypeAvatar('coder', { id: 'a', name: 'x' }, '2'))
})

test('randomAvatar: valid, seeded, varied', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 50; i++) {
    const s = randomAvatar(`seed${i}`)
    assert.deepEqual(cleanAvatar(s), s)
    assert.deepEqual(s, randomAvatar(`seed${i}`))
    seen.add(JSON.stringify(s))
  }
  assert.ok(seen.size > 45)
})
