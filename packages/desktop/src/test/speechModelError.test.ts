import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LocalWhisperStatus } from '@boathouse/protocol'
import { modelError } from '../renderer/src/components/TranscriberFields'

const FAILED = 'Downloading the model failed. Check the internet connection and try again.'
const st = (o: Partial<LocalWhisperStatus>): LocalWhisperStatus => ({ binary: '/usr/bin/whisper-cli', brew: false, model: 'base.en', ready: false, models: [], error: FAILED, ...o })

test('a failed speech-model download is told once whisper is installed, and until the model is there', () => {
  assert.equal(modelError(st({})), FAILED)
  assert.equal(modelError(st({ binary: null })), undefined) // the install card says it
  assert.equal(modelError(st({ ready: true })), undefined) // an old error, the model is there now
  assert.equal(modelError(st({ error: undefined })), undefined)
  assert.equal(modelError(undefined), undefined)
})
