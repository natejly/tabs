import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, SECRET_ENV_NAME } from './index.js'

test('SECRET_ENV_NAME covers every name the daemon, desktop, redact and ctxpanel lists caught', () => {
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_APIKEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'DB_PASSWORD', 'BOATHOUSE_UC_CREDENTIAL', 'SSH_AUTH_SOCK', 'openai_api_key', 'TOKEN_FILE', 'PRIVATE_KEY_PATH', 'OAUTH_CLIENT_SECRET', 'AUTH_TOKEN', 'AUTHORIZATION'])
    assert.ok(SECRET_ENV_NAME.test(k), k)
  for (const k of ['PATH', 'HOME', 'LANG', 'SHELL', 'TERM', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME'])
    assert.ok(!SECRET_ENV_NAME.test(k), k)
})

test('DEFAULT_SETTINGS: webhooks and plan fallback are on by default (protocol comments say so)', () => {
  assert.equal(DEFAULT_SETTINGS.allowWebhooks, true)
  assert.equal(DEFAULT_SETTINGS.planFallback, true)
})
