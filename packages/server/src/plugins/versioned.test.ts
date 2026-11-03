import assert from 'node:assert/strict'
import { test } from 'node:test'
import { versioned } from './versioned.js'

const V = versioned({ noun: 'file', items: 'x', vers: 'y', body: 'text', title: 'name', titleOp: 'rename', idKey: 'fileId', maxBody: 1000, readTool: 'file_read' })
const run = (ops: any[]) => V.applyOps('hello world', 'n', ops)

test('applyOps: wrong op shapes are normalized', () => {
  assert.equal(run([{ old: 'hello', new: 'bye' }]).body, 'bye world')
  assert.equal(run([{ type: 'str_replace', old: 'hello', new: 'bye' }]).body, 'bye world')
  assert.equal(run([{ str_replace: { old: 'hello', new: 'bye' } }]).body, 'bye world')
  assert.equal(run([{ text: 'all new' }]).body, 'all new')
  assert.equal(run([{ replace_all: { text: 'all new' } }]).body, 'all new')
  assert.equal(run([{ replace_all: 'all new' }]).body, 'all new')
  assert.equal(run([{ name: 'm.txt' }]).title, 'm.txt')
})

test('applyOps: bad op error shows valid ops and shape', () => {
  assert.throws(() => run([{ foo: 1 }]), /missing "op"\. Valid ops: str_replace, rename, replace_all\. Shape: \{"op":"str_replace"/)
  assert.throws(() => run([{ op: 'nope' }]), /unknown op "nope"\. Valid ops/)
})

test('opsParam: items declare op enum and required', () => {
  const p = V.opsParam() as any
  assert.deepEqual(p.items.properties.op.enum, ['str_replace', 'rename', 'replace_all'])
  assert.deepEqual(p.items.required, ['op'])
})
