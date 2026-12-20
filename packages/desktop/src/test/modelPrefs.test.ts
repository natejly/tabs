import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrangeModels } from '../renderer/src/plugins/claude-code/tab/claude'
import { codeKey } from '../renderer/src/plugins/claude-code/tab/keys'

const L = [{ id: 'default', label: 'Default' }, { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]
test('custom ids are added once, hidden ones drop (not the current one or Default), favorites go first', () => {
  const out = arrangeModels(L, { custom: ['x', 'x', 'a'], hidden: ['a', 'b', 'default'], favorites: ['c', 'x'] }, 'b').map((m) => m.id)
  assert.deepEqual(out, ['c', 'x', 'default', 'b'])
})
test('Mod+Shift+K is the model key', () => {
  assert.equal(codeKey({ key: 'K', code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, target: null } as never, true), 'model')
})
