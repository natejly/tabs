import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { profileError, readAgents, resolveEntry, splitModel, writeAgents } from './agents.js'
import { checkPiArgs, checkSignIn, fxSubModels, kiroSubModels, modeRule, parseFxModels, parseFxSignedOut, pickMode, signInEnv, subOptions } from './profiles.js'

test('Pi launch arguments: flags that change the mode or the session are refused, --provider needs --model', () => {
  assert.equal(checkPiArgs(['--thinking', 'high']), undefined)
  assert.equal(checkPiArgs(['--provider', 'x', '--model', 'y']), undefined)
  assert.match(checkPiArgs(['--mode', 'rpc'])!, /--mode/)
  assert.match(checkPiArgs(['--session=abc'])!, /--session/)
  assert.match(checkPiArgs(['-c'])!, /-c/)
  assert.match(checkPiArgs(['--provider', 'x'])!, /go together/)
})

test('Antigravity sign-in: methods, project and location checked; env only from the chosen method', () => {
  assert.equal(checkSignIn({ signIn: 'google' }), undefined)
  assert.match(checkSignIn({ signIn: 'enterprise' })!, /needs a project/)
  assert.match(checkSignIn({ signIn: 'google', project: 'p' })!, /only go with/)
  assert.match(checkSignIn({ signIn: 'nope' })!, /listed/)
  assert.match(checkSignIn({ signIn: 'vertex', project: 'a b' })!, /project id/)
  assert.deepEqual(signInEnv({ signIn: 'enterprise', project: 'p1', location: 'us-central1' }), { GOOGLE_CLOUD_PROJECT: 'p1', GOOGLE_CLOUD_LOCATION: 'us-central1' })
  assert.deepEqual(signInEnv({ signIn: 'vertex' }), { GOOGLE_GENAI_USE_VERTEXAI: 'true' })
  assert.deepEqual(signInEnv({ signIn: 'api-key' }), {})
})

test('profile fields only go with their preset; they resolve to env and launch args', () => {
  assert.match(profileError({ id: 'a', preset: 'gemini', signIn: 'google', enabled: true })!, /Antigravity/)
  assert.match(profileError({ id: 'a', preset: 'kiro', launchArgs: '--x', enabled: true })!, /Pi/)
  const a = resolveEntry({ id: 'a', preset: 'antigravity', signIn: 'enterprise', project: 'p', location: 'l', enabled: true })!
  assert.deepEqual([a.profile, a.env], ['antigravity', { GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_CLOUD_LOCATION: 'l' }])
  const p = resolveEntry({ id: 'b', preset: 'pi', launchArgs: '--thinking high', enabled: true })!
  assert.deepEqual(p.args, ['--thinking', 'high'])
})

test('model word: agent id then a sub-choice', () => {
  assert.deepEqual(splitModel('Kiro/Spec'), { word: 'kiro', sub: 'Spec' })
  assert.deepEqual(splitModel('a1/codex:gpt-x'), { word: 'a1', sub: 'codex:gpt-x' })
  assert.deepEqual(splitModel(undefined), { word: '' })
})

test('modes per step: Kiro is Supervised or Full access only; fx and Muse have Auto', () => {
  assert.deepEqual(modeRule('kiro', 'review'), { option: { id: 'autopilot', value: 'off' } })
  assert.deepEqual(modeRule('kiro', 'act'), { option: { id: 'autopilot', value: 'on' } })
  assert.deepEqual(modeRule('fx', 'review'), { option: { id: 'mode', value: 'auto' } })
  const offered = [{ id: 'a', name: 'Supervised' }, { id: 'b', name: 'Auto' }, { id: 'c', name: 'Full access' }]
  assert.equal(pickMode(modeRule('muse', 'review'), offered), 'b')
  assert.equal(pickMode(modeRule('muse', 'ask'), offered), 'a')
  assert.equal(pickMode(modeRule('muse', 'act'), [{ id: 'a', name: 'Supervised' }]), undefined)
})

test('fx backends: grouped models, signed-out backends show their login, sub-choices become options', () => {
  const models = parseFxModels([{ id: 'm1', name: 'M One', provider: 'codex' }, { id: 'g1', provider: 'google' }, { id: '', provider: 'google' }])
  assert.deepEqual(models, { codex: [{ id: 'm1', label: 'M One' }], google: [{ id: 'g1', label: 'g1' }] })
  const out = parseFxSignedOut({ providers: [{ id: 'grok', signedIn: false }, { id: 'codex', signedIn: true }] })
  const subs = fxSubModels(models, out)
  assert.deepEqual(subs.filter((s) => s.group === 'Grok subscription'), [{ id: 'grok:signed-out', label: 'Signed out: run fx login grok in Terminal', group: 'Grok subscription' }])
  assert.deepEqual(subs.filter((s) => s.group === 'Codex subscription').map((s) => s.id), ['codex:default', 'codex:m1'])
  assert.deepEqual(subOptions('fx', 'codex:m1'), [{ id: 'provider', value: 'codex' }, { id: 'model', value: 'm1' }])
  assert.deepEqual(subOptions('fx', 'codex:default'), [{ id: 'provider', value: 'codex' }])
})

test('Kiro agents: built-in Spec and Plan plus the owner\'s own agent files', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kiro-'))
  try {
    fs.mkdirSync(path.join(home, '.kiro', 'agents'), { recursive: true })
    fs.writeFileSync(path.join(home, '.kiro', 'agents', 'reviewer.json'), '{}')
    fs.writeFileSync(path.join(home, '.kiro', 'agents', 'bad name.json'), '{}')
    assert.deepEqual(kiroSubModels(home).map((s) => `${s.group}:${s.id}`), ['Built-in agents:spec', 'Built-in agents:plan', 'Your agents:reviewer'])
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('writeAgents rejects a bad profile field in the owner\'s words', () => {
  const ctx = { store: () => ({ get: () => undefined, put: () => undefined }) } as never
  assert.throws(() => writeAgents(ctx, [{ id: 'p', preset: 'pi', launchArgs: '--mode rpc', enabled: true }]), /--mode/)
  assert.throws(() => writeAgents(ctx, [{ id: 'p', preset: 'antigravity', signIn: 'enterprise', enabled: true }]), /project/)
  assert.deepEqual(readAgents(ctx), [])
})
