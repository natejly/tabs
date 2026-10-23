import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { TailscaleStatus } from '@boathouse/protocol'

const CLIS = ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']
const port = () => String(process.env.PORT ?? 4000)

export const findCli = (): string | undefined => CLIS.find((p) => existsSync(p))

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** Pure: tailscale `status --json` + `serve status --json` -> TailscaleStatus. */
export function parseStatus(statusJson: unknown, serveJson: unknown, p = port()): TailscaleStatus {
  const s = rec(statusJson)
  const connected = s.BackendState === 'Running'
  const dns = rec(s.Self).DNSName
  const selfDnsName = typeof dns === 'string' && dns ? dns.replace(/\.$/, '') : undefined
  const serve = rec(serveJson)
  const funnel = Object.values(rec(serve.AllowFunnel)).some((v) => v === true)
  const proxied = Object.values(rec(serve.Web)).some((w) =>
    Object.values(rec(rec(w).Handlers)).some((h) => {
      const proxy = rec(h).Proxy
      return typeof proxy === 'string' && new RegExp(`:${p}(/|$)`).test(proxy)
    }))
  const out: TailscaleStatus = { installed: true, connected, funnel }
  if (selfDnsName) out.selfDnsName = selfDnsName
  if (proxied && selfDnsName) out.serveUrl = `https://${selfDnsName}`
  return out
}

const run = (cli: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(cli, args, { timeout: 3000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))

export async function status(): Promise<TailscaleStatus> {
  const cli = findCli()
  if (!cli) return { installed: false, connected: false, funnel: false }
  let st: unknown
  try { st = JSON.parse(await run(cli, ['status', '--json'])) } catch { return { installed: true, connected: false, funnel: false } }
  let sv: unknown = null
  try { sv = JSON.parse(await run(cli, ['serve', 'status', '--json'])) } catch { /* no serveUrl */ }
  return parseStatus(st, sv)
}

/** `tailscale serve --bg <port>` (tailnet only). Refuses while Funnel is on. */
export async function serve(p = port()): Promise<TailscaleStatus> {
  const cli = findCli()
  if (!cli) throw new Error('Tailscale is not installed')
  if ((await status()).funnel) throw new Error('Funnel is on. Turn it off first: tailscale funnel off')
  await run(cli, ['serve', '--bg', p])
  return status()
}
