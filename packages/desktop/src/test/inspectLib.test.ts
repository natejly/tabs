import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { inspectKind, passwordNeeded } from '../renderer/src/lib/inspect'
import { kindOfName } from '../renderer/src/lib/uploads'
import { isCut } from '../renderer/src/plugins/docs/TextPreview'

describe('file previews', () => {
  it('tells a missing password from a wrong one, and ignores other failures', () => {
    assert.equal(passwordNeeded({ status: 409, message: 'This file requires a password.' }), 'required')
    assert.equal(passwordNeeded({ status: 409, message: 'Incorrect password. Try again.' }), 'incorrect')
    assert.equal(passwordNeeded({ status: 400, message: 'password' }), undefined)
  })
  it('lets the composer attach what the viewers open', () => {
    assert.equal(kindOfName('a.zip'), 'other'); assert.equal(inspectKind('a.dmg'), 'archive'); assert.equal(inspectKind('a.WEBM'), 'video')
    assert.equal(kindOfName('x.py'), 'text'); assert.equal(kindOfName('x.exe'), undefined)
  })
  it('spots text the server cut short', () => {
    assert.equal(isCut('abc\n[Showing the first 80,000 characters of 3 MB; the full file is attached]'), true)
    assert.equal(isCut('abc'), false)
  })
})
