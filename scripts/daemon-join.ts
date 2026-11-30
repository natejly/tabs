// Enroll this computer's daemon with another server: pnpm daemon-join <url> <code> [--label <name>]   or   pnpm daemon-join <boathouse://join link>
// Redeems a computer pairing code (the grant is whatever the code was minted with), then stores { url, deviceToken, label } in <data root>/daemon-servers.json (0600).
// A running headless daemon notices the file within a couple of seconds and connects; a daemon started later reads it at start. Prints no secret.
import { hostname } from 'node:os'
import { pathToFileURL } from 'node:url'
import type { PairCompleteResponse, PairGrant } from '../packages/protocol/src/index.js'
import { resolveDataRoot } from '../packages/protocol/src/dataroot.js'
import { machineId } from '../packages/daemon/src/machine-id.js'
import { saveServer, serversFile } from '../packages/daemon/src/servers.js'
import { isPairableUrl } from '../packages/desktop/src/main/remote.js'
import { parseJoin } from '../packages/desktop/src/main/join.js'

export interface Target { url: string; code: string; name?: string }
export interface Opts { targets: Target[]; label: string; dataRoot: string }
export interface Result { url: string; ok: boolean; grant?: PairGrant; error?: string }

const USAGE = 'Usage: pnpm daemon-join <url> <code> [--label <name>] [--data-root <dir>]\n       pnpm daemon-join <boathouse://join link> [--label <name>]\n  url    the other server, e.g. http://100.64.1.2:4000 (https, or http over Tailscale)\n  code   a pairing code from that server (Settings > Serving > Add a computer, or pnpm pair)'

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Opts | { error: string } {
  const pos: string[] = []
  let label = hostname(), dataRoot = resolveDataRoot(env)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--') continue
    if (a === '--label' || a === '--data-root') {
      const v = argv[++i]
      if (!v || v.startsWith('--')) return { error: `${a} needs a value.\n${USAGE}` }
      if (a === '--label') label = v.trim().slice(0, 200) || label; else dataRoot = v
    } else if (a.startsWith('--')) return { error: `Unknown option ${a}.\n${USAGE}` }
    else pos.push(a)
  }
  if (pos[0]?.startsWith('boathouse://')) {
    const nodes = parseJoin(pos[0])
    if (!nodes) return { error: 'That is not a valid boathouse://join link.' }
    return { targets: nodes.map((n) => ({ url: n.url, code: n.code, name: n.name })), label, dataRoot }
  }
  if (pos.length !== 2) return { error: USAGE }
  const [url, code] = pos as [string, string]
  if (!isPairableUrl(url)) return { error: 'The address must be https, or http to a Tailscale (100.x.y.z) address.' }
  if (!/^(\d{6}|\d{8})$/.test(code)) return { error: 'A pairing code is 6 or 8 digits.' }
  return { targets: [{ url: url.replace(/\/+$/, ''), code }], label, dataRoot }
}

/** Redeems each code as this computer (its machine id, platform and label) and stores the device token. One failure never stops the rest. */
export async function enroll(o: Opts, f: typeof fetch = fetch): Promise<Result[]> {
  const id = machineId(o.dataRoot)
  const out: Result[] = []
  for (const t of o.targets) { // one at a time: each server has one live code and a rate limit
    try {
      const r = await f(`${t.url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: t.code, label: o.label, platform: process.platform, machineId: id }), signal: AbortSignal.timeout(15_000) })
      const j = (await r.json().catch(() => null)) as (Partial<PairCompleteResponse> & { error?: string }) | null
      if (!r.ok || !j?.deviceToken) { out.push({ url: t.url, ok: false, error: j?.error ?? `HTTP ${r.status}` }); continue }
      saveServer(o.dataRoot, { url: t.url, deviceToken: j.deviceToken, label: t.name ?? o.label })
      out.push({ url: t.url, ok: true, ...(j.grant ? { grant: j.grant } : {}) })
    } catch (e) { out.push({ url: t.url, ok: false, error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : "Can't reach that address" }) }
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = parseArgs(process.argv.slice(2))
  if ('error' in o) { console.error(o.error); process.exit(2) }
  const results = await enroll(o)
  for (const r of results) console.log(r.ok ? `  joined  ${r.url}${r.grant === 'owner' ? ' (owner grant)' : ''}` : `  FAILED  ${r.url}: ${r.error}`)
  if (results.some((r) => r.ok)) console.log(`\nSaved to ${serversFile(o.dataRoot)}. A running daemon connects within a few seconds; otherwise start it (or restart its service).`)
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}
