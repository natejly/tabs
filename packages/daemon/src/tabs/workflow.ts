// tabs workflow: signals and the shared store of durable workflows (Labs). Each subcommand calls one route of a running server.
import { WORKFLOW_TERMINAL, type WorkflowJournalEntry, type WorkflowRun, type WorkflowRunView, type WorkflowsView } from '@boathouse/protocol'
import { api, CliError, flags, out, printJson, sleep, type Conn, type Global } from './client.js'

export const WORKFLOW_USAGE = `tabs workflow list [--status <s>] [--workflow <name>] [--definitions]   runs (newest first), or the loaded definitions
tabs workflow show <run>                      one run: status, what it waits on, steps
tabs workflow run <name> ['<json input>'] [--version <v>]   refused for this command: start runs in the app (a Bot's shell can run it)
tabs workflow answer <run> <choice> [--name <ask>] [--reason <text>] [--withdraw]   answer the question a run waits on
tabs workflow resume <run>  |  cancel <run>
tabs workflow logs <run> [--follow]           the journal: steps, agent threads, waits, answers with their reasons
tabs workflow signal '<json>' --run <id> --wait <name>
tabs workflow signal '<json>' --workflow <name> --channel <channel> [--ttl 7d]
tabs workflow signal-all '<json>' --channel <channel> [--workflow <name>]
tabs workflow store list [prefix]  |  get <key>  |  set <key> '<json>'  |  delete <key>
  Signals wake a run's wait; one sent before its wait opens is kept (7 days unless --ttl).
  The store is durable key-value state shared by every workflow. Workflows must be on (Settings > Labs). Every command uses the same owner token as the other tabs commands; list, show and logs only read.`

const q = encodeURIComponent
const when = (at: number): string => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })
const short = (v: unknown, n = 120): string => { const t = typeof v === 'string' ? v : JSON.stringify(v) ?? ''; return t.length > n ? `${t.slice(0, n - 1)}…` : t }
export const waitText = (r: Pick<WorkflowRun, 'status' | 'waiting' | 'error'>): string => {
  const w = r.waiting
  if (w?.kind === 'ask') return `asks: ${w.text ?? w.name}${w.options?.length ? ` [${w.options.join(' | ')}]` : ''}`
  if (w) return `waiting on ${w.kind} "${w.name}"${w.wakeAt ? ` until ${when(w.wakeAt)}` : ''}${w.pool ? ` (pool ${w.pool}, ${w.ahead ?? 0} ahead)` : ''}`
  return r.error ? short(r.error) : ''
}
export const runLine = (r: WorkflowRun): string => `${r.id.slice(0, 8)}  ${r.status.padEnd(9)} ${(r.title ?? r.workflow).slice(0, 40).padEnd(40)} ${r.workflow} v${r.version}  ${when(r.startedAt)}${waitText(r) ? `  ${waitText(r)}` : ''}`
export const logLine = (j: WorkflowJournalEntry): string => `${when(j.at)}  ${j.kind.padEnd(6)} ${j.state.padEnd(7)} ${j.name}${j.data?.threadId ? `  thread ${j.data.threadId.slice(0, 8)}` : ''}${j.error ? `  error: ${short(j.error)}` : j.value !== undefined && j.value !== null ? `  ${short(typeof j.value === 'object' && 'summary' in (j.value as object) ? (j.value as { summary: unknown }).summary : j.value)}` : ''}${j.data?.reason ? `  (reason: ${short(j.data.reason, 200)})` : ''}`

/** A run by its full id or the unique prefix `list` prints. */
async function runId(c: Conn, given: string | undefined): Promise<string> {
  if (!given) throw new CliError('Give the run id (the first column of `tabs workflow list`).', 2)
  if (given.length >= 20) return given
  const hits = (await api<WorkflowRun[]>(c, 'GET', '/api/workflows/runs')).filter((r) => r.id.startsWith(given))
  if (hits.length !== 1) throw new CliError(hits.length ? `${given} matches ${hits.length} runs; give more of the id.` : `No run starts with ${given}.`, 1)
  return hits[0]!.id
}

const parse = (t: string | undefined): unknown => { if (t === undefined) return null; try { return JSON.parse(t) } catch { throw new CliError(`${t.slice(0, 40)} is not JSON. Quote strings: '"yes"'.`, 2) } }

export async function workflow(argv: readonly string[], _g: Global, c: () => Promise<Conn>): Promise<number> {
  const [sub, ...rest] = argv
  if (sub === 'list' || sub === 'ls') {
    const f = flags(rest, { options: { status: { type: 'string' }, workflow: { type: 'string' }, definitions: { type: 'boolean' } } }), v = f.values
    if (v.definitions) {
      const view = await api<WorkflowsView>(await c(), 'GET', '/api/workflows')
      if (_g.json) printJson(view); else { for (const d of view.definitions) out(`${d.name} v${d.version}${d.latest ? ' (latest)' : ''}  ${d.runs} run${d.runs === 1 ? '' : 's'}  ${d.file}${d.description ? `  ${d.description}` : ''}`); for (const e of view.errors) out(`! ${e.file}${e.line ? `:${e.line}` : ''} ${e.message}`) }
      return 0
    }
    const runs = await api<WorkflowRun[]>(await c(), 'GET', `/api/workflows/runs?${[v.status ? `status=${q(v.status)}` : '', v.workflow ? `workflow=${q(v.workflow)}` : ''].filter(Boolean).join('&')}`)
    if (_g.json) printJson(runs); else if (!runs.length) out('No runs.'); else for (const r of runs) out(runLine(r))
    return 0
  }
  if (sub === 'show') {
    const conn = await c(), r = await api<WorkflowRunView>(conn, 'GET', `/api/workflows/runs/${q(await runId(conn, rest[0]))}`)
    if (_g.json) { printJson(r); return 0 }
    out(runLine(r)); if (r.subject) out(`subject: ${r.subject}`); if (r.output !== undefined && r.output !== null) out(`result: ${short(r.output, 400)}`)
    for (const j of r.journal) out(`  ${logLine(j)}`)
    return r.status === 'waiting' && r.waiting?.kind === 'ask' ? 2 : r.status === 'failed' ? 1 : 0
  }
  if (sub === 'logs') {
    const f = flags(rest, { options: { follow: { type: 'boolean' } } }), conn = await c(), id = await runId(conn, f.positionals[0])
    const seen = new Set<string>()
    for (;;) {
      const r = await api<WorkflowRunView>(conn, 'GET', `/api/workflows/runs/${q(id)}`)
      for (const j of r.journal) { const k = `${j.id}|${j.state}`; if (!seen.has(k)) { seen.add(k); out(_g.json ? JSON.stringify(j) : logLine(j)) } }
      if (!f.values.follow || WORKFLOW_TERMINAL.includes(r.status)) return r.status === 'failed' ? 1 : 0
      await sleep(2000)
    }
  }
  if (sub === 'run' || sub === 'start') {
    const f = flags(rest, { options: { version: { type: 'string' } } })
    if (!f.positionals[0]) throw new CliError('Give the workflow name (`tabs workflow list --definitions`).', 2)
    const r = await api<WorkflowRun>(await c(), 'POST', '/api/workflows/runs', { workflow: f.positionals[0], ...(f.positionals[1] !== undefined ? { input: parse(f.positionals[1]) } : {}), ...(f.values.version ? { version: f.values.version } : {}) })
    if (_g.json) printJson(r); else out(`Started ${r.id.slice(0, 8)}  ${runLine(r)}`)
    return 0
  }
  if (sub === 'answer') {
    const f = flags(rest, { options: { name: { type: 'string' }, reason: { type: 'string' }, withdraw: { type: 'boolean' } } })
    const choice = f.values.withdraw ? null : f.positionals.slice(1).join(' ')
    if (choice !== null && !choice) throw new CliError('Give the answer, or --withdraw.', 2)
    const conn = await c(), id = await runId(conn, f.positionals[0])
    const name = f.values.name ?? (await api<WorkflowRun>(conn, 'GET', `/api/workflows/runs/${q(id)}`)).waiting?.name
    if (!name) throw new CliError('That run is not waiting on a question.', 1)
    const r = await api<WorkflowRun>(conn, 'POST', `/api/workflows/runs/${q(id)}/answer`, { name, choice, ...(f.values.reason ? { reason: f.values.reason } : {}) })
    if (_g.json) printJson(r); else out(runLine(r))
    return 0
  }
  if (sub === 'cancel' || sub === 'resume') {
    const conn = await c(), r = await api<WorkflowRun>(conn, 'POST', `/api/workflows/runs/${q(await runId(conn, rest[0]))}/${sub}`, {})
    if (_g.json) printJson(r); else out(runLine(r))
    return 0
  }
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
