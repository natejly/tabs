// tabs workflow: signals and the shared store of durable workflows (Labs). Each subcommand calls one route of a running server.
import { api, CliError, flags, printJson, type Conn, type Global } from './client.js'

export const WORKFLOW_USAGE = `tabs workflow signal '<json>' --run <id> --wait <name>
tabs workflow signal '<json>' --workflow <name> --channel <channel> [--ttl 7d]
tabs workflow signal-all '<json>' --channel <channel> [--workflow <name>]
tabs workflow store list [prefix]  |  get <key>  |  set <key> '<json>'  |  delete <key>
  Signals wake a run's wait; one sent before its wait opens is kept (7 days unless --ttl).
  The store is durable key-value state shared by every workflow. Workflows must be on (Settings > Labs).`

const parse = (t: string | undefined): unknown => { if (t === undefined) return null; try { return JSON.parse(t) } catch { throw new CliError(`${t.slice(0, 40)} is not JSON. Quote strings: '"yes"'.`, 2) } }

export async function workflow(argv: readonly string[], _g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === 'signal' || sub === 'signal-all') {
    const f = flags(rest, { options: { run: { type: 'string' }, wait: { type: 'string' }, workflow: { type: 'string' }, channel: { type: 'string' }, ttl: { type: 'string' } } })
    const value = parse(f.positionals[0]), v = f.values
    if (sub === 'signal-all') {
      if (!v.channel) throw new CliError('signal-all needs --channel.', 2)
      printJson(await api(await c(), 'POST', '/api/workflows/signal-all', { channel: v.channel, ...(v.workflow ? { workflow: v.workflow } : {}), value }))
      return 0
    }
    const address = v.run && v.wait ? { runId: v.run, wait: v.wait } : v.workflow && v.channel ? { workflow: v.workflow, channel: v.channel } : undefined
    if (!address) throw new CliError('Give --run and --wait, or --workflow and --channel.', 2)
    printJson(await api(await c(), 'POST', '/api/workflows/signal', { address, value, ...(v.ttl ? { ttl: v.ttl } : {}) }))
    return 0
  }
  if (sub === 'store') {
    const [op, key, val] = rest
    if (op === 'list') { printJson(await api(await c(), 'GET', `/api/workflows/store?prefix=${encodeURIComponent(key ?? '')}`)); return 0 }
    if (op === 'get' && key) { printJson(await api(await c(), 'GET', `/api/workflows/store?key=${encodeURIComponent(key)}`)); return 0 }
    if (op === 'set' && key && val !== undefined) { printJson(await api(await c(), 'POST', '/api/workflows/store', { key, value: parse(val) })); return 0 }
    if (op === 'delete' && key) { printJson(await api(await c(), 'DELETE', `/api/workflows/store?key=${encodeURIComponent(key)}`)); return 0 }
  }
  process.stdout.write(`${WORKFLOW_USAGE}\n`)
  return sub ? 2 : 0
}
