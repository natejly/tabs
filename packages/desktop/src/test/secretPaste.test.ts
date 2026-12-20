import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectSecrets, typedKeys, uniqueName } from '../renderer/src/lib/secretPaste'

test('keys are found bare or as NAME=value; prose and VITE_ vars are left alone', () => {
  const a = 'sk-ant-api03-' + 'a'.repeat(30), g = 'ghp_' + 'b'.repeat(36)
  assert.deepEqual(detectSecrets(`${a}\nMY_TOKEN=${g}\n`), [{ value: a, name: 'anthropic_key' }, { value: g, name: 'my_token' }])
  assert.deepEqual(detectSecrets('please use ' + a), [])
  assert.deepEqual(detectSecrets(`VITE_KEY=${a}`), [])
  assert.deepEqual(detectSecrets('hello'), [])
  assert.equal(uniqueName('x', new Set(['x', 'x_2'])), 'x_3')
})

test('typed keys are found inside prose', () => {
  const a = 'sk-ant-api03-' + 'a'.repeat(30)
  assert.deepEqual(typedKeys(`use "${a}", thanks`), [a])
  assert.deepEqual(typedKeys('no key here'), [])
})

test('looksPastedKey: one key-shaped value arriving in one step is a paste; typing and plain text are not', async () => {
  const { looksPastedKey } = await import('../renderer/src/lib/secretPaste')
  assert.equal(looksPastedKey('', 'ghp_' + 'a'.repeat(36)), true)
  assert.equal(looksPastedKey('ghp_' + 'a'.repeat(35), 'ghp_' + 'a'.repeat(36)), false)
  assert.equal(looksPastedKey('', 'just a long ordinary sentence here'), false)
  assert.equal(looksPastedKey('', 'ghp_' + 'a'.repeat(36) + '\nsk-' + 'b'.repeat(30)), false)
})
