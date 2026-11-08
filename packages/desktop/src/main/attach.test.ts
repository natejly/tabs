import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { attachDecision } from './logic'

test('attachDecision: same id attaches, different refuses, missing attaches unverified', () => {
  const mine = dataRootId('/tmp/a')
  assert.equal(attachDecision(mine, mine), 'attach')
  assert.equal(attachDecision(mine, dataRootId('/tmp/b')), 'refuse')
  assert.equal(attachDecision(mine, undefined), 'attach-unverified')
})
