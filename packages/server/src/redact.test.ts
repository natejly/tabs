import assert from 'node:assert/strict'
import { test } from 'node:test'
import { redactSecrets, rememberEnvSecrets, rememberSecret } from './redact.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

test('redactSecrets: hides each secret shape, leaves ordinary text alone', () => {
  const pos = [
    'sk-ant-api03-abcdefghijklmnopqrstuvwx', 'AKIAABCDEFGHIJKLMNOP', 'ghp_' + 'a'.repeat(36), 'github_pat_' + 'A1_'.repeat(10),
    'xoxb-1234567890-abcdef', 'AIza' + 'a'.repeat(35), '-----BEGIN RSA PRIVATE KEY-----\nabc\ndef\n-----END RSA PRIVATE KEY-----',
    'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4',
    'fw_' + 'a'.repeat(24), 'GOCSPX-' + 'a'.repeat(24), 'gsk_' + 'a'.repeat(24), 'xai-' + 'a'.repeat(24), 'fc-' + 'a'.repeat(24),
  ]
  for (const s of pos) assert.equal(redactSecrets(`here: ${s} done`), 'here: [secret hidden] done', s)
  assert.equal(redactSecrets('Authorization: Bearer abcdefghijklmnopqrstuvwxyz'), 'Authorization: Bearer [secret hidden]')
  assert.equal(redactSecrets('password=hunter2hunter2'), 'password=[secret hidden]')
  assert.equal(redactSecrets('API_KEY: abcdef123456'), 'API_KEY: [secret hidden]')
  for (const s of ['https://example.com/a?b=c#d', 'token count: 12', 'The quick brown fox jumps.', 'run rm -rf build to clean', 'secret: short'])
    assert.equal(redactSecrets(s), s, s)
})

test('redactSecrets: hides remembered exact values, ignores short ones', () => {
  rememberSecret('fwtest_abcdefghijklmnop')
  assert.equal(redactSecrets('key is fwtest_abcdefghijklmnop ok'), 'key is [secret hidden] ok')
  rememberSecret('short')
  assert.equal(redactSecrets('short text'), 'short text')
})

test('rememberEnvSecrets: remembers KEY/TOKEN/SECRET/PASSWORD vars only', () => {
  rememberEnvSecrets({ FOO_API_KEY: 'envsecret_0123456789', PATH: '/usr/bin:/bin:/usr/local/bin' })
  assert.equal(redactSecrets('k=envsecret_0123456789!'), 'k=[secret hidden]!')
  assert.equal(redactSecrets('PATH is /usr/bin:/bin:/usr/local/bin'), 'PATH is /usr/bin:/bin:/usr/local/bin')
})

test('loop: owner chat hides a key the model wrote; model history keeps it', async () => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwx'
  const claude = new FakeClaude([[text(`Your key is ${key}`)], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(main.id)
    const a = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'assistant_text')
    assert.equal(a?.kind === 'assistant_text' && a.text, 'Your key is [secret hidden]')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'again' })
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1].messages), new RegExp(key))
  } finally {
    cleanup()
  }
})
