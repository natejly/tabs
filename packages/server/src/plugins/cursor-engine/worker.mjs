// Runs @cursor/sdk for Boathouse in its own process, so Stop can SIGKILL the SDK and every shell it started, and so the agent's shell never inherits the server's environment.
// Plain ESM, no Boathouse imports. Usage: node worker.mjs <status|login|logout|session> [sdk module path (tests)]. JSON lines out on stdout; `session` also reads JSON lines on stdin.
// Credentials: this file never reads or writes one. The SDK keeps its own sign-in; we only ask `Cursor.auth.status()`, which never returns the key.
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

// The SDK's `node:sqlite` import prints an ExperimentalWarning on stderr, and a failed run quotes stderr in the owner-facing error. A node flag would break WORKER_CMD (cli.ts), so the default warning printer goes instead (real errors are not warnings).
process.removeAllListeners('warning')

// session: `session <id> [sdk]` (the id only labels the process, so boot recovery can recognise it); others: `<mode> [sdk]`.
const [mode, ...rest] = process.argv.slice(2)
const sdkPath = mode === 'session' ? rest[1] : rest[0]
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const plain = (e) => ({ name: e?.name, message: String(e?.message ?? e).slice(0, 500), code: typeof e?.code === 'string' ? e.code : undefined, status: typeof e?.status === 'number' ? e.status : undefined })

async function load() {
  const sdk = await import(sdkPath ? pathToFileURL(sdkPath).href : '@cursor/sdk')
  let version = sdk.version
  if (!version && !sdkPath) {
    // The package hides ./package.json behind its exports map: walk up from its main file instead.
    for (let d = path.dirname(createRequire(import.meta.url).resolve('@cursor/sdk')); d !== path.dirname(d); d = path.dirname(d)) {
      try { const j = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); if (j.name === '@cursor/sdk') { version = j.version; break } } catch { /* keep climbing */ }
    }
  }
  return { sdk, version }
}

/** SIGKILL our own process group and the group of every process we started: a shell Cursor runs may sit in a group of its own, and once we are gone it is reparented to 1 and cannot be found again. */
function killTree() {
  const groups = new Set()
  try {
    const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number))
    const kids = new Set([process.pid])
    for (let grew = true; grew;) { grew = false; for (const [p, pp, g] of rows) if (!kids.has(p) && kids.has(pp)) { kids.add(p); groups.add(g); grew = true } }
  } catch { /* kill what we can */ }
  groups.delete(process.pid)
  for (const g of groups) if (g > 1) try { process.kill(-g, 'SIGKILL') } catch { /* gone */ }
  try { process.kill(-process.pid, 'SIGKILL') } catch { /* not a group leader */ }
}

async function main() {
  let loaded
  try { loaded = await load() } catch (e) {
    if (mode === 'status') return out({ ev: 'status', installed: false })
    return out({ ev: 'error', ...plain(e), code: 'not_installed' })
  }
  const { Agent, Cursor } = loaded.sdk

  if (mode === 'status') {
    try {
      const st = await Cursor.auth.status()
      const signedIn = st?.status === 'logged-in'
      const models = signedIn ? await Cursor.models.list().catch(() => []) : []
      return out({ ev: 'status', installed: true, version: loaded.version, signedIn, ...(typeof st?.email === 'string' ? { email: st.email } : {}), models: (Array.isArray(models) ? models : []).slice(0, 80).map((m) => ({ id: String(m.id), label: String(m.displayName || m.id) })) })
    } catch (e) { return out({ ev: 'status', installed: true, version: loaded.version, error: plain(e).message }) }
  }
  if (mode === 'login') {
    try {
      await Cursor.auth.login({ openBrowser: false, onLoginUrl: (url) => out({ ev: 'url', url }) })
      return out({ ev: 'done' })
    } catch (e) { return out({ ev: 'error', ...plain(e) }) }
  }
  if (mode === 'logout') {
    try { await Cursor.auth.logout(); return out({ ev: 'done' }) } catch (e) { return out({ ev: 'error', ...plain(e) }) }
  }
  if (mode !== 'session') return out({ ev: 'error', message: `unknown mode ${mode}` })

  let agent
  let run
  const finish = async (r) => { run = undefined; out({ ev: 'result', ...r }) }
  const lines = createInterface({ input: process.stdin })
  // The parent went away (closed, or the server was SIGKILLed): take the whole process group, so a shell Cursor started cannot outlive its session.
  lines.on('close', () => { killTree(); process.exit(0) })
  for await (const line of lines) {
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.op === 'open') {
      try {
        if ((await Cursor.auth.status())?.status !== 'logged-in') { out({ ev: 'error', code: 'signed_out', message: 'not signed in' }); process.exit(0) }
        const listed = m.model ? await Cursor.models.list().catch(() => []) : []
        const hit = (Array.isArray(listed) ? listed : []).find((x) => x.id === m.model || (Array.isArray(x.aliases) && x.aliases.includes(m.model)))
        if (m.model && !hit) out({ ev: 'log', text: `Cursor does not offer ${m.model}; using its own default\n` })
        // Boathouse's gate rides on a preToolUse/beforeShellExecution/beforeMCPExecution hook read from the session's own HOME (the "user" layer; hooks.ts). The repo's settings ('project') and plugins stay unloaded: a repo is not trusted. The tool list drops sub-agents, diffs, web and computer use. The sandbox and Auto-review are asked for, but nothing here can confirm they started.
        // MCP is off unless Boathouse hands over its own browser server (`m.mcp`, in memory only: the SDK's local runtime keeps inline servers in this process): then the "mcp" tool family is on with that one inline server. If the SDK refuses it, the agent starts again without it, so a session always starts.
        const tools = ['shell', 'read', 'edit', 'grep', 'glob', 'ls', 'readLints', 'updateTodos', 'readTodos']
        let mcp = m.mcp && typeof m.mcp.url === 'string' ? { type: 'http', url: m.mcp.url, headers: m.mcp.headers && typeof m.mcp.headers === 'object' ? m.mcp.headers : {} } : undefined
        const build = (withMcp) => ({ model: { id: hit ? hit.id : 'default' }, name: 'Boathouse', mode: 'agent', tools: withMcp ? [...tools, 'mcp'] : tools, ...(withMcp ? { mcpServers: { boathouse: mcp } } : {}), local: { cwd: m.cwd, autoReview: true, sandboxOptions: { enabled: true }, settingSources: ['user', 'team', 'mdm'], enableAgentRetries: true } })
        const make = (withMcp) => { const o = build(withMcp); return m.resume ? Agent.resume(m.resume, o) : Agent.create(o) }
        try { agent = await make(!!mcp) } catch (e) { if (!mcp || e?.name === 'AgentNotFoundError') throw e; mcp = undefined; agent = await make(false) }
        const options = build(false)
        out({ ev: 'ready', agentId: agent.agentId, model: options.model.id, mcp: !!mcp, options })
      } catch (e) { out({ ev: 'error', ...plain(e) }); process.exit(0) }
    } else if (m.op === 'send' && agent && !run) {
      try {
        run = await agent.send(String(m.text ?? ''))
        const r = run
        void (async () => {
          try { for await (const x of r.stream()) out({ ev: 'msg', m: x }) } catch (e) { out({ ev: 'log', text: `stream: ${plain(e).message}\n` }) }
          const res = await r.wait()
          await finish({ status: res.status, result: res.result, error: res.error, usage: res.usage })
        })().catch((e) => finish({ status: 'error', error: plain(e) }))
      } catch (e) { await finish({ status: 'error', error: plain(e) }) }
    } else if (m.op === 'cancel') { try { await run?.cancel() } catch { /* the result event says how it ended */ } }
    else if (m.op === 'close') { try { agent?.close() } catch { /* exiting anyway */ } killTree(); process.exit(0) }
  }
}
main().then(() => { if (mode !== 'session') process.exit(0) }, (e) => { out({ ev: 'error', ...plain(e) }); process.exit(1) })
