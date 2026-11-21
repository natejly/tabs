// End-to-end canary: fake secrets pushed through every user-facing sink must never come back out. Values are fake; failures print labels only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from './http.js'
import { clearErrors, initErrors, recordError } from './errors.js'
import { initLog, log } from './log.js'
import { HttpError } from './util.js'
import { rememberEnvSecrets } from './redact.js'
import { storeKey } from './providers/keys.js'
import { net, post } from './plugins/notify/push.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const ENV_NAME = 'FAKE_SERVICE_TOKEN'
const CANARIES: Record<string, string> = {
  envValue: 'canaryEnvValue_9f8e7d6c5b4a',
  anthropic: 'sk-ant-api03-' + 'C'.repeat(40),
  github: 'ghp_' + 'c'.repeat(36),
  slack: 'xoxb-1234567890-canarycanary',
  jwt: 'eyJcanaryhead1234.eyJcanarybody1234.canarysig12345678',
  aws: 'AKIA' + 'CANARY0123456789'.slice(0, 16),
  bearer: 'canaryBearerToken0123456789abcdef',
  providerKey: 'sk-proj-' + 'k'.repeat(40),
}
const HOME = '/Users/canaryuser'
const REQ = 'req_canary0123456789'
const BLOB = [...Object.values(CANARIES).map((v, i) => (i === 6 ? `Authorization: Bearer ${v}` : v)), `${HOME}/secret/file.txt`, REQ].join(' | ')
const auth = { authorization: 'Bearer tok', 'content-type': 'application/json' }

const noLeak = (sink: string, out: string, user = false) => {
  assert.ok(out.length > 0, `${sink} produced nothing`)
  for (const [label, v] of Object.entries(CANARIES)) assert.ok(!out.includes(v), `${sink} leaked ${label}`)
  if (user) {
    assert.ok(!out.includes(HOME), `${sink} leaked home path`)
    assert.ok(!out.includes(REQ), `${sink} leaked request id`)
  }
}

let prevEnv: string | undefined
const realOut = { err: console.error, warn: console.warn, write: process.stderr.write }
let captured = ''
before(() => {
  prevEnv = process.env[ENV_NAME]
  process.env[ENV_NAME] = CANARIES.envValue
  rememberEnvSecrets()
  console.error = console.warn = (...a: unknown[]) => void (captured += a.join(' ') + '\n')
  process.stderr.write = ((s: string) => ((captured += s), true)) as typeof process.stderr.write
})
after(() => {
  if (prevEnv === undefined) delete process.env[ENV_NAME]; else process.env[ENV_NAME] = prevEnv
  console.error = realOut.err; console.warn = realOut.warn; process.stderr.write = realOut.write
  initLog(':memory:'); initErrors(':memory:')
})

const route: PluginManifest = {
  id: 'canaryroute', name: 'C', icon: 'x', version: '1.0.0', description: 'c', hot: [], outbound: [], defaultEnabled: false, tools: [],
  routes: (app) => { app.get('/api/canary', () => { throw new HttpError(400, BLOB) }) },
}
const tool: PluginManifest = {
  id: 'canarytool', name: 'T', icon: 'x', version: '1', description: 't', hot: [], outbound: [], defaultEnabled: false,
  tools: [{ name: 'canary_run', description: 'x', required: [], properties: {}, summary: () => 'run', run: async () => BLOB }],
}

test('canary: logs', () => {
  const { root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    initLog(root)
    captured = ''
    log.info('canary', BLOB, { nested: { v: BLOB }, list: [BLOB], err: new Error(BLOB) })
    log.error('canary', 'x', { stack: BLOB })
    const file = fs.readFileSync(path.join(root, 'logs', 'server.log'), 'utf8')
    noLeak('log file', file, true)
    noLeak('log console', captured, true)
    assert.ok(file.includes('[secret hidden]'))
  } finally { initLog(':memory:'); cleanup() }
})

test('canary: errors + /api/errors + errors.jsonl', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    initErrors(root); initLog(root); clearErrors()
    const e = new Error(BLOB); e.stack = `Error: ${BLOB}\n    at ${HOME}/x.ts:1:1`
    recordError(e, { source: 'canary', scope: 'canary', fields: { detail: BLOB, nested: [{ k: BLOB }] } })
    const body = await (await createApp(ctx, 'tok').request('/api/errors', { headers: auth })).text()
    noLeak('/api/errors', body, true)
    const jsonl = fs.readFileSync(path.join(root, 'logs', 'errors.jsonl'), 'utf8')
    noLeak('errors.jsonl', jsonl, true)
    assert.ok(body.includes('[secret hidden]'))
  } finally { initErrors(':memory:'); initLog(':memory:'); clearErrors(); cleanup() }
})

test('canary: API error payload', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [route])
  try {
    const r = await createApp(ctx, 'tok').request('/api/canary', { headers: auth })
    assert.equal(r.status, 400)
    const t = await r.text()
    noLeak('HttpError response', t, true)
    assert.ok(t.includes('[secret hidden]'))
  } finally { cleanup() }
})

test('canary: notification push', async () => {
  const realFetch = net.fetch
  const seen: string[] = []
  net.fetch = (async (url: string, init?: RequestInit) => {
    seen.push(JSON.stringify([url, init?.headers, typeof init?.body === 'string' ? init.body : '']))
    return new Response('ok')
  }) as typeof net.fetch
  try {
    await post('https://ntfy.example', 'topic', { title: BLOB, message: BLOB })
    const out = seen.join('\n')
    noLeak('ntfy request', out, true)
    assert.ok(out.includes('[secret hidden]'))
  } finally { net.fetch = realFetch }
})

test('canary: inbox', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.inbox.publish({ id: 'canary1', agentId: main.id, kind: 'info', title: BLOB, summary: BLOB, href: `chat/${main.id}` } as never)
    const out = JSON.stringify(ctx.inbox.list())
    noLeak('inbox list', out)
    const api = await (await createApp(ctx, 'tok').request('/api/inbox', { headers: auth })).text()
    noLeak('/api/inbox', api)
    assert.ok(out.includes('[secret hidden]'))
  } finally { cleanup() }
})

test('canary: tool result in transcript', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'canary_run', {})], [text(`done ${BLOB}`)]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [tool])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'canarytool'] })
    const events: string[] = []
    ctx.hub.subscribe((ch, p) => { if (!(ch === 'entry' && (p as { body?: { kind?: string } }).body?.kind === 'user_message')) events.push(JSON.stringify({ ch, p })) })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: BLOB })
    await ctx.loop.idle(main.id)
    const page = JSON.stringify(ctx.tx.page(main.id, undefined, 100))
    assert.ok(page.includes('tool_result') || page.includes('tool_call'), 'no tool entries stored')
    const bodies = ctx.tx.page(main.id, undefined, 100).map((e) => e.body).filter((b) => b.kind !== 'user_message')
    noLeak('transcript', JSON.stringify(bodies))
    assert.ok(JSON.stringify(bodies).includes('[secret hidden]'))
    assert.ok(events.length > 0, 'no SSE events captured')
    noLeak('sse events', events.join('\n'))
  } finally { cleanup() }
})

test('canary: loop-log', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.trace.event({ kind: 'canary', detail: BLOB })
    const t = await (await createApp(ctx, 'tok').request('/api/loop-log', { headers: auth })).text()
    noLeak('/api/loop-log', t, true)
  } finally { cleanup() }
})

test('canary: settings + providers API responses', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    storeKey(ctx, 'openai', CANARIES.providerKey)
    const app = createApp(ctx, 'tok')
    for (const p of ['/api/settings', '/api/providers', '/api/plugins', '/api/agents']) {
      const r = await app.request(p, { headers: auth })
      noLeak(p, await r.text())
    }
    const prov = (await (await app.request('/api/providers', { headers: auth })).json()) as { id: string; last4?: string }[]
    assert.equal(prov.find((x) => x.id === 'openai')?.last4, 'kkkk')
  } finally { cleanup() }
})
// Skipped: exports (desktop export has its own test); vault (needs Keychain-backed key).
