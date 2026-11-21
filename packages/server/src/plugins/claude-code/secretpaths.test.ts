import assert from 'node:assert/strict'
import test from 'node:test'
import { SECRET } from './secretpaths.js'

test('the tool gate names the same secret files the Files view hides', () => {
  for (const f of ['/r/service-account.json', '/r/service-account-prod.json', 'secrets.yaml', '/r/secrets.yml', '/r/key.pem.bak', '/r/cert.pem.old']) assert.ok(SECRET.test(f), f)
  for (const f of ['/r/service-accounts/readme.md', '/r/my-secrets.yaml.md', '/r/pemfile.txt', '/r/secrets.json5']) assert.ok(!SECRET.test(f), f)
})
