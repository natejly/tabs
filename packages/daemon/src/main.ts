import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { CredentialIpcMessage, CredentialResponse, Platform, UcHelloRequest } from '@boathouse/protocol'
import { leaveAppBundle } from '@boathouse/protocol/dataroot'
import { createAudit } from './audit.js'
import { scrubProcessEnv } from './env.js'
import { createExecutor } from './executor.js'
import { applyRemote, effectivePermission, type Remote } from './permission.js'
import { dataRoot, loadSettings } from './settings.js'
import { STATE_CHECK_MS, claimDaemonState, exitReason, readDaemonState, readPrivateText, readSupervisor, writePrivateText } from './state.js'
import { createTransport } from './transport.js'

const log = (m: string) => console.log(`[daemon ${new Date().toISOString()}] ${m}`)
const supervised = process.argv.includes('--supervised')
const serverUrl = process.env.BOATHOUSE_SERVER_URL || 'http://localhost:4000'
const root = dataRoot()
const left = leaveAppBundle(root) // shells and tools inherit cwd; never the signed bundle
if (left) log(left)
const envCredential = process.env.BOATHOUSE_UC_CREDENTIAL
scrubProcessEnv() // D2: nothing secret stays in the daemon's own env (or leaks into shells)

function machineId(): string {
  if (process.env.BOATHOUSE_MACHINE_ID) return process.env.BOATHOUSE_MACHINE_ID
  const f = join(root, 'machine-id')
  try { return readPrivateText(f) || mint() } catch { return mint() }
  function mint() { const id = randomUUID(); writePrivateText(f, id); return id }
}

/** Env, else IPC handoff from the desktop app, else mint via the owner token in server.json. */
async function getCredential(): Promise<{ credential: string; machineId: string; standalone?: boolean }> {
  if (envCredential) return { credential: envCredential, machineId: machineId() }
  const parentPort = (process as unknown as { parentPort?: { once(ev: 'message', cb: (e: { data: unknown }) => void): void } }).parentPort
  if (parentPort) { // packaged: started by the desktop app as an Electron utilityProcess
    const msg = await new Promise<CredentialIpcMessage | null>((res) => {
      const t = setTimeout(() => res(null), 10_000)
      parentPort.once('message', (e) => {
        if ((e.data as CredentialIpcMessage)?.type === 'boathouse-local-exec-credential') { clearTimeout(t); res(e.data as CredentialIpcMessage) }
      })
    })
    if (msg) return { credential: msg.credential, machineId: msg.machineId }
    log('no parentPort credential within 10 s; trying standalone mint')
  } else if (process.send && process.connected) {
    const msg = await new Promise<CredentialIpcMessage | null>((res) => {
      const t = setTimeout(() => res(null), 10_000)
      process.on('message', (m: unknown) => {
        if ((m as CredentialIpcMessage)?.type === 'boathouse-local-exec-credential') { clearTimeout(t); res(m as CredentialIpcMessage) }
      })
    })
    if (msg) return { credential: msg.credential, machineId: msg.machineId }
    log('no IPC credential within 10 s; trying standalone mint')
  }
  const sj = join(root, 'server.json')
  if (!existsSync(sj)) throw new Error(`no credential: set BOATHOUSE_UC_CREDENTIAL or start the server (missing ${sj})`)
  const { token } = JSON.parse(readFileSync(sj, 'utf8')) as { token: string }
  const id = machineId()
  return { credential: await mint(token, id), machineId: id, standalone: true }
}

async function mint(token: string, id: string): Promise<string> {
  const r = await fetch(serverUrl.replace(/\/+$/, '') + '/api/uc/credential', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machineId: id, label: hostname() }),
  })
  if (!r.ok) throw new Error(`credential mint failed: HTTP ${r.status}`)
  return ((await r.json()) as CredentialResponse).credential
}

async function main() {
  const { credential, machineId: id, standalone } = await getCredential()
  const me = claimDaemonState(root)
  log(`serving ${serverUrl} as ${id} (pid ${me.pid}, generation ${me.generation}${supervised ? ', supervised' : ''})`)

  const audit = createAudit(root)
  const ac = new AbortController()
  const hello = (): UcHelloRequest => {
    const s = loadSettings(root)
    return {
      label: hostname(), localRoot: s.localRoot, supervised, localToolPermission: effectivePermission(s), // its own level, not what the server asked: other computers may match it
      ...(s.localToolPermissionCeiling ? { localToolPermissionCeiling: s.localToolPermissionCeiling } : {}),
      capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true, ...(supervised && process.env.BOATHOUSE_HOST_APP ? { app: true as const } : {}), ...(process.platform === 'darwin' ? { chrome: true as const, imsg: true as const, desktop: true as const } : {}) },
      platform: process.platform as Platform,
    }
  }
  let remote: Remote | undefined // the level the owner chose for this computer in Settings (server side); a ceiling in settings.json still caps it
  const onConfig = (c: Remote) => {
    const next = { permission: c.permission, name: c.name ?? remote?.name }
    if (next.permission !== (remote?.permission ?? null)) audit({ ev: 'remote-permission', permission: next.permission, ceiling: loadSettings(root).localToolPermissionCeiling ?? null })
    remote = next
  }
  let reminted = false
  const onUnauthorized = async (): Promise<string> => {
    if (standalone && !reminted) {
      reminted = true
      log('server rejected credential (401); re-minting once')
      return mint((JSON.parse(readFileSync(join(root, 'server.json'), 'utf8')) as { token: string }).token, id)
    }
    log('server rejected credential (401); exiting')
    process.exit(3)
  }
  const transport = createTransport({ serverUrl, credential, machineId: id, hello, signal: ac.signal, onConfig, log, debug: (m) => { if (process.env.BOATHOUSE_LOG_LEVEL?.toLowerCase() === 'debug') log(m) }, onUnauthorized })
  const executor = createExecutor({ getSettings: () => applyRemote(loadSettings(root), remote), send: transport.send, audit })

  const quit = (why: string) => {
    log(`exiting: ${why}`)
    executor.cancelAll()
    ac.abort()
    setTimeout(() => process.exit(0), 300).unref()
  }
  let lastTick = Date.now()
  setInterval(() => {
    const now = Date.now()
    const why = exitReason({
      ownPid: process.pid, daemon: readDaemonState(root), supervised, supervisor: readSupervisor(root),
      startedAt: me.startedAt, inflight: executor.inflight, now, lastTick,
    })
    lastTick = now
    if (why) quit(why)
  }, STATE_CHECK_MS).unref()
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => quit(sig))

  await transport.run(executor.handle)
}

main().catch((e) => { console.error(`[daemon] fatal: ${(e as Error).message}`); process.exit(1) })
