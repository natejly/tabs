import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createDockerBox, type DockerFn } from './plugins/computer/docker.js'
import type { PluginManifest } from './plugins/types.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { clearErrors, installProcessHandlers, onUncaughtException, onUnhandledRejection, recentErrors, recordError, setErrorReporter } from './errors.js'

describe('errors', { concurrency: 1 }, () => {
const boom: PluginManifest = {
  id: 'boom', name: 'Boom', icon: 'x', version: '1.0.0', description: 'boom', hot: [], outbound: [], defaultEnabled: false, tools: [],
  routes: (app) => { app.get('/api/boom', () => { throw new Error('route blew sk-abcdefghijklmnopqrstuvwxyz12') }) },
}

test('route errors are redacted into errors.jsonl and GET /api/errors; client errors are not', async () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [boom])
  try {
    const app = createApp(ctx, 'tok')
    assert.equal((await app.request('/api/errors')).status, 401)
    const blown = await app.request('/api/boom', { headers: { authorization: 'Bearer tok' } })
    assert.equal(blown.status, 500)
    const client = await app.request('/api/agents/nope', { method: 'DELETE', headers: { authorization: 'Bearer tok' } })
    assert.equal(client.status, 404)
    const res = await app.request('/api/errors', { headers: { authorization: 'Bearer tok' } })
    assert.equal(res.status, 200)
    const body = await res.json() as { errors: { msg: string; source: string; scope: string }[] }
    assert.equal(body.errors.some((e) => e.source === 'http' && e.msg.includes('route blew')), true)
    assert.equal(JSON.stringify(body).includes('sk-abcdefghijklmnopqrstuvwxyz12'), false)
    assert.match(JSON.stringify(body), /\[secret hidden\]/)
    assert.equal(body.errors.some((e) => e.msg.includes('No such agent')), false)
    const file = fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8')
    assert.match(file, /route blew/)
    assert.equal(file.includes('sk-abcdefghijklmnopqrstuvwxyz12'), false)
  } finally { cleanup() }
})

test('process handlers record uncaughtException and unhandledRejection', () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const off = installProcessHandlers()
    try {
      assert.ok(process.listeners('uncaughtException').includes(onUncaughtException))
      assert.ok(process.listeners('unhandledRejection').includes(onUnhandledRejection))
      onUnhandledRejection(new Error('rejection-boom'))
      const hit = recentErrors().find((e) => e.msg === 'rejection-boom')
      assert.equal(hit?.source, 'unhandledRejection')
      assert.equal(hit?.scope, 'process')
      assert.match(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), /rejection-boom/)
    } finally { off() }
  } finally { cleanup() }
})

test('ErrorReporter is a no-op until one is set', () => {
  clearErrors()
  const seen: string[] = []
  recordError(new Error('before'), { source: 'test', scope: 'test' })
  setErrorReporter({ report(err) { seen.push(err instanceof Error ? err.message : String(err)) } })
  try {
    recordError(new Error('piped'), { source: 'test', scope: 'test' })
    assert.deepEqual(seen, ['piped'])
  } finally { setErrorReporter(null) }
  recordError(new Error('after'), { source: 'test', scope: 'test' })
  assert.deepEqual(seen, ['piped'])
})

test('a failed container exec is recorded with the bot id', async () => {
  clearErrors()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const docker: DockerFn = async (args) => {
    if (args[0] === 'exec') throw new Error('docker exploded')
    if (args[0] === 'inspect') return { stdout: '', stderr: 'No such object', combined: '', code: 1 }
    return { stdout: '', stderr: '', combined: '', code: 0 }
  }
  try {
    const box = createDockerBox('img', { docker, idleMs: 60_000 })
    await assert.rejects(() => box.exec('bot-9', 'echo hi'), /docker exploded/)
    const hit = recentErrors().find((e) => e.botId === 'bot-9')
    assert.equal(hit?.source, 'exec')
    assert.match(fs.readFileSync(path.join(ctx.cfg.dataRoot, 'logs', 'errors.jsonl'), 'utf8'), /bot-9/)
  } finally { cleanup() }
})
})
