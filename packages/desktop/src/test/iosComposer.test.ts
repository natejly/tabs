import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const file = readFileSync(path.join(import.meta.dirname, '../../../../ios/Boathouse/Views/Composer/ComposerView.swift'), 'utf8')

// Read from the source, like iosMotion.test.ts: these are SwiftUI views, which only build on a Mac.
test('iPhone: the full-screen editor warns that Send skips a waiting card, as the composer does', () => {
  const at = file.indexOf('private struct DraftEditor')
  assert.ok(at > 0)
  const composer = file.slice(0, at), editor = file.slice(at)
  assert.match(composer, /var skipWarning: String\? \{ busy && pendingApproval \? "Replying will skip the pending card" : nil \}/)
  assert.match(composer, /if let skipWarning \{ Text\(skipWarning\)/)
  assert.match(composer, /DraftEditor\([^]*?\bwarning: skipWarning,/)
  assert.match(editor, /if let warning \{ Text\(warning\)/)
})
