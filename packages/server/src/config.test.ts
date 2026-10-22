import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { envPaths } from './config.js'

test('envPaths ends with the data root .env, the lowest-precedence entry', () => {
  const prev = process.env.GROKBOT_DATA_ROOT
  process.env.GROKBOT_DATA_ROOT = '/tmp/some-data-root'
  try { assert.equal(envPaths().at(-1), path.join('/tmp/some-data-root', '.env')) } finally {
    if (prev === undefined) delete process.env.GROKBOT_DATA_ROOT; else process.env.GROKBOT_DATA_ROOT = prev
  }
})
