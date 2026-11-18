// Runs @cursor/sdk for Boathouse in its own process, so Stop can SIGKILL the SDK and every shell it started, and so the agent's shell never inherits the server's environment.
// Plain ESM, no Boathouse imports. Usage: node worker.mjs <status|login|logout|session> [sdk module path (tests)]. JSON lines out on stdout; `session` also reads JSON lines on stdin.
// Credentials: this file never reads or writes one. The SDK keeps its own sign-in; we only ask `Cursor.auth.status()`, which never returns the key.
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

const [mode, sdkPath] = process.argv.slice(2)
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
  lines.on('close', () => process.exit(0)) // the parent went away
  for await (const line of lines) {
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.op === 'open') {
      try {
        if ((await Cursor.auth.status())?.status !== 'logged-in') { out({ ev: 'error', code: 'signed_out', message: 'not signed in' }); process.exit(0) }
        const listed = m.model ? await Cursor.models.list().catch(() => []) : []
        const hit = (Array.isArray(listed) ? listed : []).find((x) => x.id === m.model || (Array.isArray(x.aliases) && x.aliases.includes(m.model)))
        if (m.model && !hit) out({ ev: 'log', text: `Cursor does not offer ${m.model}; using its own default\n` })
        // Cursor has no approval callback: the only levers are its sandbox (shell and file writes stay in the folder) and its own Auto-review. Both on, always. The repo's own Cursor settings (hooks, MCP) stay unloaded: a repo is not trusted.
        const options = { model: { id: hit ? hit.id : 'default' }, name: 'Boathouse', mode: 'agent', local: { cwd: m.cwd, autoReview: true, sandboxOptions: { enabled: true }, settingSources: ['user', 'team', 'mdm', 'plugins'], enableAgentRetries: true } }
        agent = m.resume ? await Agent.resume(m.resume, options) : await Agent.create(options)
        out({ ev: 'ready', agentId: agent.agentId, model: options.model.id, options })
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
    else if (m.op === 'close') { try { agent?.close() } catch { /* exiting anyway */ } process.exit(0) }
  }
}
main().then(() => { if (mode !== 'session') process.exit(0) }, (e) => { out({ ev: 'error', ...plain(e) }); process.exit(1) })
