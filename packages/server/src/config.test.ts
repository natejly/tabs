import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { envPaths } from './config.js'

test('envPaths ends with the data root .env, the lowest-precedence entry', () => {
  const prevB = process.env.BOATHOUSE_DATA_ROOT
  const prevG = process.env.GROKBOT_DATA_ROOT
  const restore = () => {
    if (prevB === undefined) delete process.env.BOATHOUSE_DATA_ROOT; else process.env.BOATHOUSE_DATA_ROOT = prevB
    if (prevG === undefined) delete process.env.GROKBOT_DATA_ROOT; else process.env.GROKBOT_DATA_ROOT = prevG
  }
  try {
    delete process.env.BOATHOUSE_DATA_ROOT
    process.env.GROKBOT_DATA_ROOT = '/tmp/old-data-root'
    assert.equal(envPaths().at(-1), path.join('/tmp/old-data-root', '.env'))
    process.env.BOATHOUSE_DATA_ROOT = '/tmp/some-data-root'
    assert.equal(envPaths().at(-1), path.join('/tmp/some-data-root', '.env'))
  } finally { restore() }
})
