// Link this server to another Tabs server: pnpm mesh-link <url> <code> [--reverse <url>] [--port <n>]
// <code> comes from "pnpm pair --link" on the other server. Talks only to this server over loopback with the owner token from <data root>/server.json (like pnpm pair); this server then redeems the code itself. Prints only the linked server's name.
import { pathToFileURL } from 'node:url'
import { dataRootId, resolveDataRoot } from '../packages/protocol/src/dataroot.js'
import { loadEnvFiles } from '../packages/server/src/config.js'
import { Fail, readToken } from './pair.js'

export interface LinkOpts { url: string; code: string; reverse?: string; port: number; dataRoot: string }
const USAGE = 'Usage: pnpm mesh-link <url> <code> [--reverse <url>] [--port <n>]\n  <url>      the other server, e.g. http://100.64.1.2:4000 (run "pnpm pair --link" there for the code)\n  --reverse  this server as the other one reaches it (its Tailscale address); default: what this server advertises\n  --port     this server\'s port (default: $PORT, else 4000)'

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): LinkOpts | { error: string } {
  const pos: string[] = []
  let reverse: string | undefined, port = Number(env.PORT ?? 4000)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--') continue // pnpm passes it through
    if (a === '--reverse' || a === '--port') {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value.\n${USAGE}` }
      if (a === '--reverse') reverse = v; else port = Number(v)
    } else if (a.startsWith('--')) return { error: `Unknown option ${a}.\n${USAGE}` }
    else pos.push(a)
  }
  if (pos.length !== 2) return { error: USAGE }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: `Not a valid port: ${port}.` }
  return { url: pos[0]!, code: pos[1]!, ...(reverse ? { reverse } : {}), port, dataRoot: resolveDataRoot(env) }
}

export interface Deps { fetch: typeof fetch; readToken: (dataRoot: string) => string }
/** Returns the linked server's name. Throws `Fail` with a message for the person at the terminal. */
export async function link(o: LinkOpts, d: Deps = { fetch: (...a) => fetch(...a), readToken }): Promise<string> {
  const token = d.readToken(o.dataRoot)
  const base = `http://127.0.0.1:${o.port}` // loopback only, by construction
  // The owner token goes only to the server that owns this data root (/health names it on loopback, unauthenticated).
  let theirs: unknown
  try { theirs = ((await (await d.fetch(`${base}/health`, { signal: AbortSignal.timeout(5_000) })).json()) as { dataRootId?: unknown }).dataRootId } catch { throw new Fail(`Can't reach the server on 127.0.0.1:${o.port}. Start it on this box first (and pass --port if it is not on ${o.port}). Nothing was sent.`) }
  if (theirs !== dataRootId(o.dataRoot)) throw new Fail(`The server on 127.0.0.1:${o.port} does not use the data folder ${o.dataRoot}, so nothing was sent. Pass the right --port, or set BOATHOUSE_DATA_ROOT.`)
  let r: Response
  try { r = await d.fetch(`${base}/api/mesh/peers`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: o.url, code: o.code, ...(o.reverse ? { reverseUrl: o.reverse } : {}) }), signal: AbortSignal.timeout(30_000) }) } catch { throw new Fail(`Can't reach the server on 127.0.0.1:${o.port}.`) }
  const j = (await r.json().catch(() => null)) as { name?: string; error?: string } | null
  if (r.status === 401) throw new Fail('The server refused the owner token in the data folder.')
  if (!r.ok || !j?.name) throw new Fail(`Could not link${j?.error ? `: ${String(j.error).slice(0, 300)}` : ` (${r.status})`}`)
  return j.name
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvFiles()
  const o = parseArgs(process.argv.slice(2))
  if ('error' in o) { console.error(o.error); process.exit(2) }
  link(o).then((name) => console.log(`Linked to ${name}.`), (e) => { console.error(e instanceof Fail ? e.message : `pnpm mesh-link failed: ${e instanceof Error ? e.message : 'unknown error'}`); process.exit(1) })
}
