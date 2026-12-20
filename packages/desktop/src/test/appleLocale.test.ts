import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appleLocale } from '../renderer/src/lib/appleSpeech'

const SUP = ['en-US', 'en-GB', 'fr-FR', 'fr-CA', 'ja-JP']
test('Apple locale: the picked one, else the Voice language, else the system language, else none', () => {
  assert.equal(appleLocale({ locale: 'fr-CA' }, 'auto', 'en-US', SUP), 'fr-CA')
  assert.equal(appleLocale({ locale: 'de-DE' }, 'auto', 'en-US', SUP), null) // a picked locale that is not supported never falls back silently
  assert.equal(appleLocale({ locale: '' }, 'auto', 'en-GB', SUP), 'en-GB')
  assert.equal(appleLocale({ locale: '' }, 'auto', 'en-AU', SUP), 'en-US') // same language, first supported region
  assert.equal(appleLocale({ locale: '' }, 'fr', 'en-US', SUP), 'fr-FR')
  assert.equal(appleLocale({ locale: '' }, 'ja', 'ja-JP', SUP), 'ja-JP')
  assert.equal(appleLocale({ locale: '' }, 'sw', 'en-US', SUP), null)
})
