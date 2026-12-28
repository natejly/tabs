// Mint a one-time pairing code on a headless box: pnpm pair [--owner] [--link] [--runner] [--secrets] [--label <name>] [--port <n>] [--bind] [--yes]
// Talks only to this server over loopback with the owner token from <data root>/server.json, so the token never leaves the box.
// Shows the port, data root and grant first and asks before sending anything (the wrong-server guard), then prints the address to enter on the other computer and the code. Prints nothing else secret.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { isTailnetBindHost, type BindStatus, type PairStartResponse } from '../packages/protocol/src/index.js'
import { resolveDataRoot } from '../packages/protocol/src/dataroot.js'
import { encodeJoin } from '../packages/protocol/src/joinlink.js'
import { ownServerProof } from '../packages/protocol/src/proof.js'
import { loadEnvFiles } from '../packages/server/src/config.js'

export interface Opts { codeOnly: boolean; owner: boolean; secrets: boolean; /** A server-link code (owner grant, scope mesh): for `pnpm mesh-link` on another Tabs server. */ link?: boolean; /** The code may pair an iPhone (the server never takes the redeemer's word for that). */ phone?: boolean; /** For an account that only runs coding sessions for this server, usually on this computer. Its token opens nothing else. */ runner?: boolean; bind: boolean; yes: boolean; label?: string; port: number; dataRoot: string }

const USAGE = 'Usage: pnpm pair [--owner] [--link] [--code-only] [--phone] [--runner] [--secrets] [--label <name>] [--port <n>] [--bind] [--yes]\n  --owner     the other computer gets full control (acts as the owner)\n  --code-only the code reaches coding sessions only (for another Tabs server that drives sessions here; use with --owner)\n  --link      the code links another Tabs server to this one (run pnpm mesh-link there); implies --owner\n  --phone     the code may pair an iPhone, and a QR code to scan is printed (any other code refuses a phone)\n  --runner    the code is for an account that only runs coding sessions for this server, on this computer or another; it can read and change nothing else\n  --secrets   the other computer may use saved secrets\n  --label     name for the device in Settings > Serving\n  --port      this server\'s port (default: $PORT, else 4000)\n  --bind      set the server\'s Tailscale listener from "tailscale ip -4" when none is set; your other computers then pair by themselves\n  --yes       do not ask for confirmation (required when there is no terminal)'

/** Flags only; a bad or unknown one is an error string, never a guess. */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Opts | { error: string } {
  const o: Opts = { codeOnly: false, owner: false, secrets: false, bind: false, yes: false, port: Number(env.PORT ?? 4000), dataRoot: resolveDataRoot(env) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--') continue // pnpm passes it through
    if (a === '--owner') o.owner = true
    else if (a === '--secrets') o.secrets = true
    else if (a === '--code-only') o.codeOnly = true
    else if (a === '--phone') o.phone = true
    else if (a === '--runner') o.runner = true
    else if (a === '--link') { o.link = true; o.owner = true }
    else if (a === '--bind') o.bind = true
    else if (a === '--yes') o.yes = true
    else if (a === '--label' || a === '--port') {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value.\n${USAGE}` }
      if (a === '--label') { if (!v.trim() || v.length > 200) return { error: '--label must be 1 to 200 characters.' }; o.label = v.trim() }
      else o.port = Number(v)
    } else return { error: `Unknown option ${a}.\n${USAGE}` }
  }
  if (o.link && (o.codeOnly || o.secrets)) return { error: '--link cannot be combined with --code-only or --secrets.' }
  if (o.runner && (o.owner || o.codeOnly || o.phone || o.secrets)) return { error: '--runner cannot be combined with --owner, --link, --code-only, --phone or --secrets.' }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) return { error: `Not a valid port: ${o.port}.` }
  return o
}

/** Plain words for what the code lets the other computer do. */
export function grantText(o: Pick<Opts, 'owner' | 'secrets'> & { codeOnly?: boolean; link?: boolean; runner?: boolean }): string {
  return `${o.runner ? 'Runs coding sessions for this server, and nothing else: it cannot read chats or settings, approve anything or use saved secrets' : o.link ? 'A link for another Tabs server: it can ask this server about itself and vouch for your phones here; it cannot read chats or run tools' : o.codeOnly ? 'Coding sessions only: start, watch, steer, approve and stop them' : o.owner ? 'Full control of this server, the same as you' : 'Limited access: chat and reading; settings, secrets and installs stay here'}${o.secrets ? '; it can use saved secrets' : ''}`
}

export class Fail extends Error {}

/** This box's Tailscale IPv4. Says what to do when Tailscale is missing or not connected. */
export function tailscaleIp(exec: (cmd: string, args: string[]) => string = (c, a) => execFileSync(c, a, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] })): string {
  let out: string
  try { out = exec('tailscale', ['ip', '-4']) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Fail('Tailscale is not installed on this box. Install it from https://tailscale.com/download, run "sudo tailscale up", then run pnpm pair again.')
    throw new Fail('Tailscale is installed but not connected. Run "sudo tailscale up", then run pnpm pair again.')
  }
  const ip = out.split('\n').map((l) => l.trim()).find(Boolean)
  if (!ip || !isTailnetBindHost(ip)) throw new Fail('Tailscale gave no usable address. Run "sudo tailscale up", check "tailscale ip -4" prints a 100.x.y.z address, then run pnpm pair again.')
  return ip
}

export function readToken(dataRoot: string): string {
  const f = path.join(dataRoot, 'server.json')
  let t: unknown
  try { t = JSON.parse(fs.readFileSync(f, 'utf8')).token } catch { throw new Fail(`No owner token in ${f}. Start the server once on this box (it creates it), or set TABS_DATA_ROOT to the folder it uses.`) }
  if (typeof t !== 'string' || t.length < 32) throw new Fail(`No owner token in ${f}. Start the server once on this box (it creates it), or set TABS_DATA_ROOT to the folder it uses.`)
  return t
}

export interface Deps { fetch: typeof fetch; tailscaleIp: () => string; readToken: (dataRoot: string) => string; now: () => number
  /** Shows the lines and asks y/N on a terminal; false = declined. Without a terminal it must say so (the real one throws `Fail`). */
  confirm: (lines: string[], o: Opts) => Promise<boolean> }
/** `--bind` also lets the owner's other computers in, so the person hears that first. Not with --runner: a setup script runs that one and shows nobody what it prints, so they wait until the owner is told elsewhere. */
const tells = (o: Pick<Opts, 'bind' | 'runner'>): boolean => o.bind && !o.runner
/** What the person is about to authorize, in plain words, before anything is sent. */
export function preflight(o: Opts): string[] {
  return [
    '',
    `  Server:   127.0.0.1:${o.port}`,
    `  Data:     ${o.dataRoot}`,
    `  Grants:   ${grantText(o)}`,
    `  Listener: ${o.bind ? 'will set this server\'s Tailscale listener if none is set' : o.runner ? 'no change' : 'no change (a Tailscale address must already be set)'}`,
    ...(tells(o) ? ['  Pairing:  once this server is open on your tailnet, your other computers on this Tailscale account pair with it by themselves and can run commands here, unless you turned that off ("tabs pair auto off")'] : []),
    '',
    'Is this the server you mean? The owner token in that data folder is sent to it.',
  ]
}
export async function ask(lines: string[], o: Opts): Promise<boolean> {
  console.log(lines.join('\n'))
  if (o.yes) return true
  if (!process.stdin.isTTY) throw new Fail('Not a terminal, so there is nobody to confirm. Check the server and data folder above, then run pnpm pair again with --yes.')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try { return /^y(es)?$/i.test((await rl.question('Continue? [y/N] ')).trim()) } finally { rl.close() }
}
const real: Deps = { fetch: (...a) => fetch(...a), tailscaleIp: () => tailscaleIp(), readToken, now: Date.now, confirm: ask }

/** Whatever answers on the port must prove it is the server that owns the data root the token was read from, or the owner token goes to a stranger (a tunnel to a computer with the same user name names the same data root id). Sends no token. */
export async function ownsDataRoot(o: Pick<Opts, 'port' | 'dataRoot'>, base: string, d: Pick<Deps, 'fetch'>): Promise<void> {
  const p = await ownServerProof(base, o.dataRoot, d.fetch)
  if (p === 'proved') return
  if (p === 'down') throw new Fail(`Can't reach the server on 127.0.0.1:${o.port}. Start it on this box first (and pass --port if it is not on ${o.port}). Nothing was sent.`)
  throw new Fail(`The server on 127.0.0.1:${o.port} did not prove that it uses the data folder ${o.dataRoot}, so nothing was sent. ${p === 'unknown' ? 'It may be an older version: restart it, then try again.' : 'It may be another program or another server: pass the right --port, or set TABS_DATA_ROOT to the folder that server uses.'}`)
}

/** A link as a QR code for the terminal, with the white border a phone needs to find it whatever the terminal's colours. */
export function terminalQr(text: string): string[] {
  const { modules } = (createRequire(new URL('../packages/desktop/package.json', import.meta.url))('qrcode') as { create(t: string, o: object): { modules: { size: number; get(row: number, col: number): number } } }).create(text, { errorCorrectionLevel: 'L' })
  const quiet = 4, dark = (y: number, x: number) => y >= 0 && x >= 0 && y < modules.size && x < modules.size && !!modules.get(y, x)
  const out: string[] = []
  for (let y = -quiet; y < modules.size + quiet; y += 2) { // two rows a line: the upper half block is the first, the background the second
    let line = ''
    for (let x = -quiet; x < modules.size + quiet; x++) line += dark(y, x) ? (dark(y + 1, x) ? ' ' : '\u2584') : dark(y + 1, x) ? '\u2580' : '\u2588'
    out.push(`\x1b[40;97m${line}\x1b[0m`)
  }
  return out
}

/** The whole command; returns the lines to print. Throws `Fail` with a message meant for the person at the terminal. */
export async function mint(o: Opts, d: Deps = real): Promise<string[]> {
  const token = d.readToken(o.dataRoot)
  const base = `http://127.0.0.1:${o.port}` // loopback only, by construction
  await ownsDataRoot(o, base, d)
  if (!(await d.confirm(preflight(o), o))) throw new Fail('Cancelled. Nothing was sent.')
  const call = async <T>(method: string, p: string, body?: unknown): Promise<T> => {
    let r: Response
    try { r = await d.fetch(base + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000) }) } catch {
      throw new Fail(`Can't reach the server on 127.0.0.1:${o.port}. Start it on this box first (and pass --port if it is not on ${o.port}).`)
    }
    const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null
    if (r.status === 401) throw new Fail(`The server refused the owner token in ${path.join(o.dataRoot, 'server.json')}. Is TABS_DATA_ROOT the folder the running server uses?`)
    if (!r.ok || !j) throw new Fail(`The server said no (${r.status})${j?.error ? `: ${String(j.error).slice(0, 200)}` : ''}.`)
    return j
  }
  let bind = await call<BindStatus>('GET', '/api/bind')
  if (!bind.tailnetIp && (o.bind || !o.runner)) { // an account on this computer needs no address but loopback
    if (!o.bind) throw new Fail('This server has no Tailscale address set, so the other computer would have nowhere to connect. Run pnpm pair again with --bind to set it from "tailscale ip -4" (this adds a listener on your tailnet), or turn on "Let other computers use this server" in Settings > Serving.')
    bind = await call<BindStatus>('PUT', '/api/bind', { host: d.tailscaleIp(), ...(tells(o) ? { told: true } : {}) }) // throws with instructions when Tailscale is down
  } else if (bind.tailnetIp && bind.autoPair === 'wait' && tells(o)) bind = await call<BindStatus>('PUT', '/api/bind', { host: bind.tailnetIp, told: true })
  if (!bind.tailnetIp && (o.bind || !o.runner)) throw new Fail('The server did not take a Tailscale address.')
  if (bind.restartRequired) throw new Fail(`The Tailscale address ${bind.tailnetIp} is saved but the running server is not listening on it yet. Restart the server, then run pnpm pair again.`)
  const address = bind.tailnetIp ? `http://${bind.tailnetIp}${o.port === 80 ? '' : `:${o.port}`}` : base
  const code = await call<PairStartResponse>('POST', '/api/devices/pair/start', { url: address, grant: o.owner ? 'owner' : 'device', secrets: o.secrets, ...(o.phone ? { phone: true } : {}), ...(o.link ? { scope: 'mesh' } : o.codeOnly ? { scope: 'code' } : o.runner ? { scope: 'runner' } : {}), ...(o.label ? { label: o.label } : {}) })
  const at = o.phone ? code.url || address : address // an iPhone refuses plain http to a bare number: the server answers with its Tailscale name
  const link = encodeJoin([{ name: os.hostname(), url: at, code: code.code }])
  const mins = Math.max(1, Math.round((code.expiresAt - d.now()) / 60_000))
  return [
    '',
    `  Address:  ${at}`,
    `  Code:     ${code.code}`,
    `  Grants:   ${grantText({ owner: code.grant === 'owner', secrets: code.secrets, codeOnly: o.codeOnly, link: o.link, runner: o.runner })}`,
    '',
    `The code works once and expires in ${mins} minutes.`,
    ...(o.link ? ['This code is for linking another Tabs server. On that server run: pnpm mesh-link <address above> <code> [--reverse <this server as that one sees it>]'] : o.runner ? [
      'In a terminal of the account that will run the sessions, on this computer:',
      `  bin/tabs-daemon join ${base} ${code.code}`,
      ...(bind.tailnetIp ? ['Or on another computer:', `  bin/tabs-daemon join ${address} ${code.code}`] : []),
    ] : o.phone ? [
      'In Tabs on the phone, choose Scan the QR code, or Enter a code instead and type the address and code above.',
      '',
      ...terminalQr(link),
      '',
      'Or send this link to the phone, copy it there and choose Paste pairing link:',
      `  ${link}`,
    ] : [
      'In Tabs on the other computer, open or paste this link (Settings > Serving > Pair another computer), or type the address and code there:',
      `  ${link}`,
      `Or in a terminal there, no app needed: bin/tabs-daemon join ${address} ${code.code}`,
    ]),
    '',
  ]
}

const isMain = (): boolean => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href } catch { return false } } // realpath: a server runs it through a link, /opt/tabs/current
if (isMain()) {
  loadEnvFiles() // the server's own .env may set PORT or the data root
  const o = parseArgs(process.argv.slice(2))
  if ('error' in o) { console.error(o.error); process.exit(2) }
  mint(o).then((lines) => console.log(lines.join('\n')), (e) => { console.error(e instanceof Fail ? e.message : `pnpm pair failed: ${e instanceof Error ? e.message : 'unknown error'}`); process.exit(1) })
}
