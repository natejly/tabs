import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { CredentialIpcMessage, CredentialResponse, UcHelloRequest } from '@grokbot/protocol'
import { createExecutor } from './executor.js'
import { effectivePermission } from './permission.js'
import { dataRoot, loadSettings } from './settings.js'
import { STATE_CHECK_MS, claimDaemonState, exitReason, readDaemonState, readSupervisor, writePrivate } from './state.js'
import { createTransport } from './transport.js'

const log = (m: string) => console.log(`[daemon ${new Date().toISOString()}] ${m}`)
const supervised = process.argv.includes('--supervised')
const serverUrl = process.env.GROKBOT_SERVER_URL || 'http://localhost:4000'
const root = dataRoot()

function machineId(): string {
  if (process.env.GROKBOT_MACHINE_ID) return process.env.GROKBOT_MACHINE_ID
  const f = join(root, 'machine-id')
  try { return readFileSync(f, 'utf8').trim() || mint() } catch { return mint() }
  function mint() { const id = randomUUID(); writePrivate(f, id); return id }
}

/** Env, else IPC handoff from the desktop app, else mint via the owner token in server.json. */
async function getCredential(): Promise<{ credential: string; machineId: string }> {
  if (process.env.GROKBOT_UC_CREDENTIAL) return { credential: process.env.GROKBOT_UC_CREDENTIAL, machineId: machineId() }
  if (process.send && process.connected) {
    const msg = await new Promise<CredentialIpcMessage | null>((res) => {
      const t = setTimeout(() => res(null), 10_000)
      process.on('message', (m: unknown) => {
        if ((m as CredentialIpcMessage)?.type === 'grokbot-local-exec-credential') { clearTimeout(t); res(m as CredentialIpcMessage) }
      })
    })
    if (msg) return { credential: msg.credential, machineId: msg.machineId }
    log('no IPC credential within 10 s; trying standalone mint')
  }
  const sj = join(root, 'server.json')
  if (!existsSync(sj)) throw new Error(`no credential: set GROKBOT_UC_CREDENTIAL or start the server (missing ${sj})`)
  const { token } = JSON.parse(readFileSync(sj, 'utf8')) as { token: string }
  const id = machineId()
  const r = await fetch(serverUrl.replace(/\/+$/, '') + '/api/uc/credential', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machineId: id, label: hostname() }),
  })
  if (!r.ok) throw new Error(`credential mint failed: HTTP ${r.status}`)
  return { credential: ((await r.json()) as CredentialResponse).credential, machineId: id }
}

async function main() {
  const { credential, machineId: id } = await getCredential()
  const me = claimDaemonState(root)
  log(`serving ${serverUrl} as ${id} (pid ${me.pid}, generation ${me.generation}${supervised ? ', supervised' : ''})`)

  const ac = new AbortController()
  const hello = (): UcHelloRequest => {
    const s = loadSettings(root)
    return {
      label: hostname(), localRoot: s.localRoot, supervised, localToolPermission: effectivePermission(s),
      capabilities: { shell: true, read: true, ls: true, upload: true, download: true },
    }
  }
  const transport = createTransport({ serverUrl, credential, machineId: id, hello, signal: ac.signal, log })
  const executor = createExecutor({ getSettings: () => loadSettings(root), send: transport.send })

  const quit = (why: string) => {
    log(`exiting: ${why}`)
    executor.cancelAll()
    ac.abort()
    setTimeout(() => process.exit(0), 300).unref()
  }
  setInterval(() => {
    const why = exitReason({
      ownPid: process.pid, daemon: readDaemonState(root), supervised, supervisor: readSupervisor(root),
      startedAt: me.startedAt, inflight: executor.inflight, now: Date.now(),
    })
    if (why) quit(why)
  }, STATE_CHECK_MS).unref()
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => quit(sig))

  await transport.run(executor.handle)
}

main().catch((e) => { console.error(`[daemon] fatal: ${(e as Error).message}`); process.exit(1) })
