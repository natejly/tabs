import assert from 'node:assert/strict'
import { test } from 'node:test'
import { redactSecrets, redactStreaming, redactValue, redactWindow, rememberEnvSecrets, rememberSecret } from './redact.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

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

const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwx'
/** Feed `full` one char at a time; no prefix may leak more than the 3-char `lead` of any secret. */
const feed = (full: string, leak: string[]) => {
  for (let i = 0; i <= full.length; i++) {
    const out = redactStreaming(full.slice(0, i))
    for (const l of leak) assert.ok(!out.includes(l), `leaked ${l} at ${i}: ${out}`)
  }
}

test('redactStreaming: a key arriving char by char never shows beyond its prefix', () => {
  const full = `Your key is ${KEY} ok`
  feed(full, ['sk-a', 'sk-ant', 'abcdef'])
  assert.equal(redactStreaming(`Your key is ${KEY} `), 'Your key is [secret hidden] ')
  assert.equal(redactStreaming(`Your key is ${KEY}`), 'Your key is ')
})

test('redactStreaming: an unfinished PEM block is held until its END arrives', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nabc def\nghi\n-----END RSA PRIVATE KEY-----'
  const full = `key:\n${pem}\nthanks`
  feed(full, ['abc', 'ghi', 'RSA'])
  assert.equal(redactStreaming(full), 'key:\n[secret hidden]\n')
})

test('redactStreaming: a finished PEM followed by a glued word never shows its body', () => {
  feed('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----done', ['abc'])
  assert.equal(redactStreaming('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----done '), '[secret hidden]done ')
})

test('redactWindow: a key body whose BEGIN scrolled out is dropped', () => {
  assert.ok(!redactWindow('xyz\n-----END RSA PRIVATE KEY-----\nmore\n').includes('xyz'))
})

test('redactStreaming: a remembered secret containing a space is held while partial', () => {
  rememberSecret('spaced secret value 42')
  feed('is spaced secret value 42 yes', ['spaced', 'value'])
  assert.equal(redactStreaming('is spaced secret value 42 yes'), 'is [secret hidden] ')
})

test('redactWindow: also drops a secret cut at the start of the window', () => {
  assert.equal(redactWindow(`${KEY.slice(10)} and more\n`), ' and more\n')
  assert.equal(redactWindow(`ok ${KEY} done\n`), ' [secret hidden] done\n')
})

test('redactSecrets: strips OpenAI citation markers', () => {
  // Exact example from bug report
  assert.equal(redactSecrets("I'll use Anthropic's user-level installer... citeturn0search1"), "I'll use Anthropic's user-level installer... ")
  // Delimited form: U+E200 cite U+E202 turn0search1 U+E201
  assert.equal(redactSecrets("installerciteturn0search1 next"), 'installer next')
  // Other visible types
  assert.equal(redactSecrets('see filecite:abc123 here'), 'see  here')
  assert.equal(redactSecrets('check navlist end'), 'check  end')
  assert.equal(redactSecrets('ref entity:wikipedia/foo bar'), 'ref  bar')
  assert.equal(redactSecrets('photo image_group1 done'), 'photo  done')
  // Legitimate words not stripped
  assert.equal(redactSecrets('I will cite this source'), 'I will cite this source')
  assert.equal(redactSecrets('entity count is 3'), 'entity count is 3')
})

test('redactStreaming: partial citation marker (U+E200 without close) is held back', () => {
  assert.equal(redactStreaming('Some text cite'), 'Some text ')
  // complete marker stripped; trailing word held (no trailing whitespace) — normal streaming behaviour
  assert.equal(redactStreaming('Some text citeturn0search1 done '), 'Some text  done ')
})

test('redactValue: deep-walks strings, leaves other values alone', () => {
  const v = { a: `x ${KEY}`, n: 3, b: [{ c: `Bearer ${'a'.repeat(24)}` }, 1, null, true] }
  assert.deepEqual(redactValue(v), { a: 'x [secret hidden]', n: 3, b: [{ c: 'Bearer [secret hidden]' }, 1, null, true] })
})

test('loop: streamed text never carries a partial key into the transcript', async () => {
  const claude = new FakeClaude([[text(`Your key is ${KEY}`)], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  const seen: string[] = []
  const { add, update } = ctx.tx
  ctx.tx.add = (...a: Parameters<typeof add>) => (seen.push(JSON.stringify(a[2])), add.apply(ctx.tx, a))
  ctx.tx.update = (...a: Parameters<typeof update>) => (seen.push(JSON.stringify(a[1])), update.apply(ctx.tx, a))
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(main.id)
    assert.ok(seen.some((s) => s.includes('Your key is [secret hidden]')))
    assert.ok(!seen.some((s) => s.includes('sk-ant')))
  } finally {
    cleanup()
  }
})

test('tool input: cards and audit hide a secret, the tool still runs with the real one', async () => {
  const ran: string[] = []
  const plugin: PluginManifest = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: [], defaultEnabled: false,
    tools: [{ name: 'acme_sh', description: 'sh', required: ['command'], properties: { command: { type: 'string' } }, summary: () => 'run', run: async (i) => (ran.push(String(i.command)), 'ok') }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_sh', { command: `curl -H "x: ${KEY}" host` })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(ran, [`curl -H "x: ${KEY}" host`])
    const tc = ctx.tx.page(main.id, undefined, 100).map((e) => e.body).find((b) => b.kind === 'tool_call')
    assert.ok(tc?.kind === 'tool_call' && JSON.stringify(tc.input).includes('[secret hidden]'))
    assert.ok(!JSON.stringify(ctx.tx.page(main.id, undefined, 100)).includes(KEY))
    assert.ok(!JSON.stringify(ctx.audit.list({ limit: 100 })).includes(KEY))
  } finally {
    cleanup()
  }
})
