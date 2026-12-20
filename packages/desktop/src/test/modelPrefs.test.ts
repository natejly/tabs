import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrangeModels, hasMillion, moveId, withContext } from '../renderer/src/plugins/claude-code/tab/claude'
import { codeKey } from '../renderer/src/plugins/claude-code/tab/keys'

const L = [{ id: 'default', label: 'Default' }, { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]
test('custom ids are added once, hidden ones drop (not the current one or Default), favorites go first', () => {
  const out = arrangeModels(L, { custom: ['x', 'x', 'a'], hidden: ['a', 'b', 'default'], favorites: ['c', 'x'] }, 'b').map((m) => m.id)
  assert.deepEqual(out, ['c', 'x', 'default', 'b'])
})
test('favorites keep the order the owner gave, and custom ids carry a display name', () => {
  const out = arrangeModels(L, { favorites: ['c', 'a'], custom: ['x | My X'] }).map((m) => `${m.id}:${m.label}`)
  assert.deepEqual(out, ['c:C', 'a:A', 'default:Default', 'b:B', 'x:My X'])
  assert.deepEqual(moveId(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b'])
  assert.deepEqual(moveId(['a', 'b'], 'a', -1), ['a', 'b'])
})
test('the 1M context variant toggles on the id', () => {
  assert.equal(withContext('opus', true), 'opus[1m]'); assert.equal(withContext('opus[1m]', true), 'opus[1m]'); assert.equal(withContext('opus[1m]', false), 'opus'); assert.equal(hasMillion('opus[1m]'), true)
})
test('Mod+Shift+K is the model key', () => {
  assert.equal(codeKey({ key: 'K', code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, target: null } as never, true), 'model')
})
