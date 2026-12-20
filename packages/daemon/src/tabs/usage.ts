// tabs usage: one JSON object each, from the running server. They read what is cached or recorded; nothing here asks a provider.
import { api, CliError, flags, printJson, type Conn, type Global } from './client.js'

export const USAGE_USAGE = `tabs usage <limits|tokens|cost> [--since YYYY-MM-DD] [--until YYYY-MM-DD]
  limits   the plan quotas Tabs last saw (cached), and the last 7 days' spend
  tokens   tokens per day and model
  cost     dollars per day and model, with the models that have no price yet`

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

export async function usage(argv: readonly string[], _g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub !== 'limits' && sub !== 'tokens' && sub !== 'cost') { process.stdout.write(`${USAGE_USAGE}\n`); return sub ? 2 : 0 }
  const f = flags(rest, { options: { since: { type: 'string' }, until: { type: 'string' } } })
  const conn = await c()
  if (sub === 'limits') {
    const [limits, week] = await Promise.all([api<unknown>(conn, 'GET', '/api/usage/limits').catch(() => null), api<unknown>(conn, 'GET', '/api/usage/range?range=7d')]) // no ?refresh: the cached quotas only
    printJson({ limits, last7Days: week })
    return 0
  }
  const q = new URLSearchParams({ since: f.values.since ?? day(Date.now() - 6 * 86_400_000), until: f.values.until ?? day(Date.now()) })
  const r = await api<{ since: string; until: string; days: { day: string; model: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }[]; unpriced: string[] }>(conn, 'GET', `/api/tabscli/usage?${q}`).catch((e: unknown) => { throw e instanceof CliError ? e : new CliError(String(e)) })
  const rows = sub === 'tokens'
    ? r.days.map(({ usd: _u, ...t }) => ({ ...t, total: t.input + t.output + t.cacheRead + t.cacheWrite }))
    : r.days.map(({ day: d, model, calls, usd }) => ({ day: d, model, calls, usd }))
  printJson({ since: r.since, until: r.until, ...(sub === 'cost' ? { totalUsd: r.days.reduce((n, d) => n + d.usd, 0), unpriced: r.unpriced } : { total: rows.reduce((n, d) => n + ('total' in d ? d.total : 0), 0) }), days: rows })
  return 0
}
