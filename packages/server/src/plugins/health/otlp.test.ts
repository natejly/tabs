import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { DEFAULT_TELEMETRY } from '@boathouse/protocol'
import { encode } from './otlpproto.js'
import { checkEndpoint, logsPayload, metricsPayload, post, resolveEndpoints, tracesPayload } from './otlp.js'

test('environment variables win over saved endpoints and carry headers', () => {
  const saved = { ...DEFAULT_TELEMETRY, tracesUrl: 'http://saved/v1/traces', logsUrl: 'http://saved/v1/logs' }
  const e = resolveEndpoints(saved, { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://env:4318/', OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer%20x,k=v', TABS_OTLP_LOGS_URL: 'http://own/logs' })
  assert.equal(e.traces!.url, 'http://env:4318/v1/traces')
  assert.equal(e.traces!.source, 'env')
  assert.equal(e.traces!.headers.authorization, 'Bearer x')
  assert.equal(e.logs!.url, 'http://own/logs')
  const s = resolveEndpoints(saved, {})
  assert.deepEqual([s.traces?.source, s.metrics, s.logs?.url], ['settings', undefined, 'http://saved/v1/logs'])
  assert.equal(resolveEndpoints({ ...DEFAULT_TELEMETRY, metricsUrl: 'ftp://nope' }, {}).metrics, undefined)
})

test('a fake collector receives the three payloads, and Test tells reachable, unreachable and invalid apart', async () => {
  const got: { url: string; body: any; auth?: string }[] = []
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push({ url: req.url!, body: JSON.parse(b), auth: req.headers.authorization }); res.statusCode = 200; res.end('{}') }) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  try {
    const group = { cpu: 1.5, rssMb: 10, procs: 2 }
    const reading = { t: 1000, total: group, serverAgents: group, desktop: group, monitor: { ms: 12, cpu: 0.04 }, io: { read: 5, write: 6, unit: 'bytes' as const }, tree: [] }
    assert.equal((await post({ url: `${base}/v1/metrics`, source: 'env', headers: { authorization: 'Bearer t' } }, metricsPayload(reading), 'metrics')).ok, true)
    await post({ url: `${base}/v1/logs`, source: 'env', headers: {} }, logsPayload([{ ts: new Date(2000).toISOString(), level: 'loud', surface: 'loop', msg: 'boom' }]), 'logs')
    await post({ url: `${base}/v1/traces`, source: 'env', headers: {} }, tracesPayload([{ id: 'e1', ts: 3000, kind: 'tool_run', agentId: 'a', data: { name: 'x', n: 2, nested: { y: 1 } } }]), 'traces')
    assert.equal(got[0]!.auth, 'Bearer t')
    assert.equal(got[0]!.body.resourceMetrics[0].scopeMetrics[0].metrics.length, 5)
    assert.equal(got[1]!.body.resourceLogs[0].scopeLogs[0].logRecords[0].severityText, 'ERROR')
    const span = got[2]!.body.resourceSpans[0].scopeSpans[0].spans[0]
    assert.equal(span.traceId.length, 32)
    assert.equal(span.spanId.length, 16)
    assert.equal(span.attributes.some((a: { key: string }) => a.key === 'tabs.nested'), false)
    assert.equal((await checkEndpoint('traces', `${base}/v1/traces`)).state, 'reachable')
  } finally { await new Promise((r) => srv.close(r)) }
  assert.equal((await checkEndpoint('traces', `${base}/v1/traces`, 500)).state, 'unreachable')
  assert.equal((await checkEndpoint('logs', 'file:///x')).state, 'invalid')
})

test('protobuf encoding matches the wire format of a known message', () => {
  // ExportLogsServiceRequest{ resource_logs[ scope_logs[ log_records[ severity_number=17 ] ] ] } = 0a 06 12 04 12 02 10 11
  const b = encode('LogsReq', { resourceLogs: [{ scopeLogs: [{ logRecords: [{ severityNumber: 17 }] }] }] })
  assert.equal(b.toString('hex'), '0a06120412021011')
  const span = encode('TracesReq', { resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: 'ab'.repeat(16), name: 'x' }] }] }] })
  assert.ok(span.includes(Buffer.from('ab'.repeat(16), 'hex')))
})
test('protobuf is chosen by the environment', () => {
  assert.equal(resolveEndpoints(DEFAULT_TELEMETRY, { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf' }).logs?.protobuf, true)
})
