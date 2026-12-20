/** Protobuf encoding of the three OTLP payloads this plugin builds (opentelemetry-proto: the collector, common, resource, metrics, logs and trace files). Only the fields the payload builders use are in the table. */
type Kind = 'msg' | 'str' | 'hex' | 'fixed64' | 'double' | 'varint' | 'int64' | 'bool'
interface Field { n: number; kind: Kind; of?: string; rep?: boolean }
const T: Record<string, Record<string, Field>> = {
  AnyValue: { stringValue: { n: 1, kind: 'str' }, boolValue: { n: 2, kind: 'bool' }, intValue: { n: 3, kind: 'int64' }, doubleValue: { n: 4, kind: 'double' } },
  KeyValue: { key: { n: 1, kind: 'str' }, value: { n: 2, kind: 'msg', of: 'AnyValue' } },
  Resource: { attributes: { n: 1, kind: 'msg', of: 'KeyValue', rep: true } },
  Scope: { name: { n: 1, kind: 'str' } },
  // metrics
  MetricsReq: { resourceMetrics: { n: 1, kind: 'msg', of: 'ResourceMetrics', rep: true } },
  ResourceMetrics: { resource: { n: 1, kind: 'msg', of: 'Resource' }, scopeMetrics: { n: 2, kind: 'msg', of: 'ScopeMetrics', rep: true } },
  ScopeMetrics: { scope: { n: 1, kind: 'msg', of: 'Scope' }, metrics: { n: 2, kind: 'msg', of: 'Metric', rep: true } },
  Metric: { name: { n: 1, kind: 'str' }, unit: { n: 3, kind: 'str' }, gauge: { n: 5, kind: 'msg', of: 'Gauge' } },
  Gauge: { dataPoints: { n: 1, kind: 'msg', of: 'NumberDataPoint', rep: true } },
  NumberDataPoint: { attributes: { n: 7, kind: 'msg', of: 'KeyValue', rep: true }, timeUnixNano: { n: 3, kind: 'fixed64' }, asDouble: { n: 4, kind: 'double' } },
  // logs
  LogsReq: { resourceLogs: { n: 1, kind: 'msg', of: 'ResourceLogs', rep: true } },
  ResourceLogs: { resource: { n: 1, kind: 'msg', of: 'Resource' }, scopeLogs: { n: 2, kind: 'msg', of: 'ScopeLogs', rep: true } },
  ScopeLogs: { scope: { n: 1, kind: 'msg', of: 'Scope' }, logRecords: { n: 2, kind: 'msg', of: 'LogRecord', rep: true } },
  LogRecord: { timeUnixNano: { n: 1, kind: 'fixed64' }, severityNumber: { n: 2, kind: 'varint' }, severityText: { n: 3, kind: 'str' }, body: { n: 5, kind: 'msg', of: 'AnyValue' }, attributes: { n: 6, kind: 'msg', of: 'KeyValue', rep: true } },
  // traces
  TracesReq: { resourceSpans: { n: 1, kind: 'msg', of: 'ResourceSpans', rep: true } },
  ResourceSpans: { resource: { n: 1, kind: 'msg', of: 'Resource' }, scopeSpans: { n: 2, kind: 'msg', of: 'ScopeSpans', rep: true } },
  ScopeSpans: { scope: { n: 1, kind: 'msg', of: 'Scope' }, spans: { n: 2, kind: 'msg', of: 'Span', rep: true } },
  Span: { traceId: { n: 1, kind: 'hex' }, spanId: { n: 2, kind: 'hex' }, name: { n: 5, kind: 'str' }, kind: { n: 6, kind: 'varint' }, startTimeUnixNano: { n: 7, kind: 'fixed64' }, endTimeUnixNano: { n: 8, kind: 'fixed64' }, attributes: { n: 9, kind: 'msg', of: 'KeyValue', rep: true } },
}
export const ROOT = { traces: 'TracesReq', metrics: 'MetricsReq', logs: 'LogsReq' } as const

const varint = (n: bigint): number[] => { const o: number[] = []; let v = BigInt.asUintN(64, n); while (v > 0x7fn) { o.push(Number(v & 0x7fn) | 0x80); v >>= 7n } o.push(Number(v)); return o }
const tag = (n: number, wire: number): number[] => varint(BigInt(n << 3 | wire))
const len = (n: number, b: Buffer): Buffer => Buffer.concat([Buffer.from([...tag(n, 2), ...varint(BigInt(b.length))]), b])

export function encode(msg: string, obj: Record<string, unknown>): Buffer {
  const parts: Buffer[] = []
  for (const [k, f] of Object.entries(T[msg]!)) {
    const v = obj[k]
    if (v === undefined) continue
    for (const x of f.rep ? (v as unknown[]) : [v]) {
      if (f.kind === 'msg') parts.push(len(f.n, encode(f.of!, x as Record<string, unknown>)))
      else if (f.kind === 'str') parts.push(len(f.n, Buffer.from(String(x))))
      else if (f.kind === 'hex') parts.push(len(f.n, Buffer.from(String(x), 'hex')))
      else if (f.kind === 'bool') parts.push(Buffer.from([...tag(f.n, 0), x ? 1 : 0]))
      else if (f.kind === 'varint' || f.kind === 'int64') parts.push(Buffer.from([...tag(f.n, 0), ...varint(BigInt(x as string | number))]))
      else if (f.kind === 'double') { const b = Buffer.alloc(8); b.writeDoubleLE(Number(x)); parts.push(Buffer.concat([Buffer.from(tag(f.n, 1)), b])) }
      else { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(x as string | number)); parts.push(Buffer.concat([Buffer.from(tag(f.n, 1)), b])) } // fixed64
    }
  }
  return Buffer.concat(parts)
}
