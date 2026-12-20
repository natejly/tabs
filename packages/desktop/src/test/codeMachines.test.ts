import type { CodeMachine } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseMachine, envOptions, machineName, platformLabel, reposOn, nativePicker, forPicker } from '../renderer/src/lib/codeMachines'

const m = (o: Partial<CodeMachine> & { id: string }): CodeMachine => ({ label: o.id, platform: 'linux', online: true, server: false, canRun: true, ...o })
const ms = [m({ id: 'home', label: 'sliger-ubuntu', server: true }), m({ id: 'mac', label: 'Nate MacBook Pro', platform: 'darwin', online: false, canRun: false, reason: 'Offline' }), m({ id: 'old', label: 'Old', online: true, canRun: false, reason: 'Update its Tabs app to run coding sessions' })]

test('platform labels', () => { assert.equal(platformLabel('darwin'), 'Mac'); assert.equal(platformLabel('linux'), 'Linux'); assert.equal(platformLabel('win32'), 'Windows') })

test('options: offline and unable computers are disabled with the reason', () => {
  const o = envOptions(ms)
  assert.equal(o[0]!.label, 'sliger-ubuntu · Linux · online'); assert.equal(o[0]!.disabled, undefined)
  assert.equal(o[1]!.disabled, true); assert.match(o[1]!.label, /Nate MacBook Pro · Mac · offline \(Offline\)/)
  assert.match(o[2]!.label, /unavailable \(Update its Tabs app/)
})

test('default selection', () => {
  assert.equal(chooseMachine(ms, 'mac', 'home'), 'home') // wanted is offline
  assert.equal(chooseMachine([...ms.slice(0, 1), m({ id: 'mac2', platform: 'darwin' })], 'mac2', 'home'), 'mac2')
  assert.equal(chooseMachine([ms[1]!], undefined, 'mac'), 'mac') // nothing can run: the default, shown disabled
  assert.equal(chooseMachine([ms[1]!, m({ id: 'x' })], undefined, 'mac'), 'x')
  const both = [ms[0]!, m({ id: 'mac2', platform: 'darwin' })]
  assert.equal(chooseMachine(both, undefined, 'home', 'mac2'), 'mac2') // the computer this app is on beats the server's last pick
  assert.equal(chooseMachine(both, 'home', 'home', 'mac2'), 'home') // a pick in the box still wins
  assert.equal(chooseMachine(ms, undefined, 'home', 'mac'), 'home') // this computer cannot run: the default
})

test('repos filter by machine; no machineId is the server machine', () => {
  const repos = [{ id: 'a' }, { id: 'b', machineId: 'mac' }, { id: 'c', machineId: 'local' }]
  assert.deepEqual(reposOn(repos, 'home', ms).map((r) => r.id), ['a', 'c'])
  assert.deepEqual(reposOn(repos, 'mac', ms).map((r) => r.id), ['b'])
})

test('native folder dialog only for a local server on its own machine', () => {
  assert.equal(nativePicker(false, ms[0]), true)
  assert.equal(nativePicker(true, ms[0]), false) // server on another computer
  assert.equal(nativePicker(false, ms[1]), false) // a paired computer is browsed through its daemon
  assert.equal(nativePicker(true, ms[1], 'mac'), true) // this app's own computer: its own dialog, even with the server elsewhere
})

test('machine name never falls back to a hardcoded Mac', () => {
  assert.equal(machineName(ms, undefined), 'sliger-ubuntu')
  assert.equal(machineName(ms, 'mac'), 'Nate MacBook Pro')
  assert.equal(machineName(ms, 'mac', 'Named'), 'Named')
  assert.equal(machineName([], undefined), undefined)
})

test('pickers hide archived projects and list pinned ones first', () => {
  const r = [{ id: 'a' }, { id: 'b', pinned: true }, { id: 'c', archived: true }, { id: 'd', pinned: true, archived: true }]
  assert.deepEqual(forPicker(r).map((x) => x.id), ['b', 'a'])
})
