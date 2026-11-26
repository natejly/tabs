import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webauthnAllowed } from './passkeysScope'

test('only the owner web partition may use passkeys', () => {
  const base = '/u/Library/Application Support/Boathouse/Partitions'
  assert.equal(webauthnAllowed(`${base}/boathouse-web`), true)
  assert.equal(webauthnAllowed(`${base}/bot-abc123`), false)
  assert.equal(webauthnAllowed(`${base}/export-pdf`), false)
  assert.equal(webauthnAllowed('/u/Library/Application Support/Boathouse'), false)
  assert.equal(webauthnAllowed(undefined), false) // in-memory: agentpreview:*, tabsdl
  assert.equal(webauthnAllowed(''), false)
})
