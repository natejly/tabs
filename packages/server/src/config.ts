import { resolveDataRoot } from '@boathouse/protocol/dataroot'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export interface Config {
  dataRoot: string
  port: number
  boxImage: string
  /** Where "import from Claude" looks (K4). */
  claudeSkillsDir: string
  /** Most desktops (running boxes) at once; unset means sized from the machine's memory. */
  maxBoxes?: number

  // For a server that runs with nobody at the computer. All off unless set. Nothing obeys them yet: the behavior of each one is added separately.
  /** BOATHOUSE_EXEC=strict: no command that a Bot, a repository or a plugin chose runs without a sandbox. */
  exec?: 'strict'
  /** BOATHOUSE_REQUIRE_DATA=1: a data folder without a server.db stops the start, instead of getting a new, empty one. */
  requireData?: boolean
  /** BOATHOUSE_DB_CORRUPT=stop: a damaged database stops the start, instead of being replaced by its last good copy. */
  dbCorrupt?: 'stop'
  /** BOATHOUSE_DRAIN_MS: how long a stop waits for running turns. */
  drainMs?: number
  /** BOATHOUSE_HOLD_FILE: while this file (a full path) exists, the server migrates and answers health checks but starts no work. */
  holdFile?: string
  /** BOATHOUSE_TLS=1: the tailnet address is served over TLS, with the server's own key. */
  tls?: boolean
  /** BOATHOUSE_TAILNET_IFACE: listen on the address this network interface has now, not on the saved one. */
  tailnetIface?: string
  /** BOATHOUSE_STANDBY=1: only what the owner sends starts work; routines, jobs and triggers do not. */
  standby?: boolean
}

/** Unset or empty (`NAME=` in a .env file) is off. Any other value that isn't understood is an error: read as off, a typo would quietly drop a protection. */
function setting<T>(env: NodeJS.ProcessEnv, name: string, valid: string, read: (v: string) => T | undefined): T | undefined {
  const v = env[name]
  if (!v) return undefined
  const r = read(v)
  if (r === undefined) throw new Error(`${name} cannot be ${JSON.stringify(v)}, so this server did not start. Set it to ${valid}, or leave it out.`)
  return r
}
const word = <W extends string>(env: NodeJS.ProcessEnv, name: string, w: W): W | undefined => setting(env, name, w, (v) => (v === w ? w : undefined))
const onOff = (env: NodeJS.ProcessEnv, name: string): boolean | undefined => setting(env, name, '1 for on or 0 for off', (v) => (v === '1' ? true : v === '0' ? false : undefined))
const TIMER_MAX = 2 ** 31 - 1 // a longer setTimeout fires at once

export function loadConfig(env: NodeJS.ProcessEnv = process.env, dataRoot?: string): Config {
  const checked: Partial<Config> = { // before the folder is touched
    exec: word(env, 'BOATHOUSE_EXEC', 'strict'),
    requireData: onOff(env, 'BOATHOUSE_REQUIRE_DATA'),
    dbCorrupt: word(env, 'BOATHOUSE_DB_CORRUPT', 'stop'),
    drainMs: setting(env, 'BOATHOUSE_DRAIN_MS', `a whole number of milliseconds up to ${TIMER_MAX}, such as 600000 for 10 minutes`, (v) => (/^\d+$/.test(v) && Number(v) <= TIMER_MAX ? Number(v) : undefined)),
    holdFile: setting(env, 'BOATHOUSE_HOLD_FILE', 'the full path of a file, such as /run/tabs/hold', (v) => (path.isAbsolute(v) ? v : undefined)),
    tls: onOff(env, 'BOATHOUSE_TLS'),
    // Not checked against this computer's interfaces: at boot Tailscale may still be starting. The pattern is what Linux allows as a name.
    tailnetIface: setting(env, 'BOATHOUSE_TAILNET_IFACE', 'the name of a network interface, such as tailscale0', (v) => (/^[^\s/:]{1,15}$/.test(v) && !net.isIP(v) ? v : undefined)),
    standby: onOff(env, 'BOATHOUSE_STANDBY'),
  }
  const root = dataRoot ?? resolveDataRoot(env)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  fs.chmodSync(root, 0o700)
  return { dataRoot: root, port: Number(env.PORT ?? 4000), boxImage: env.BOATHOUSE_BOX_IMAGE ?? 'node:20-bookworm', claudeSkillsDir: env.BOATHOUSE_CLAUDE_SKILLS ?? path.join(os.homedir(), '.claude', 'skills'), maxBoxes: /^\d+$/.test(env.BOATHOUSE_MAX_BOXES ?? '') && Number(env.BOATHOUSE_MAX_BOXES) >= 1 ? Number(env.BOATHOUSE_MAX_BOXES) : undefined, ...checked }
}

/** .env files checked in order: cwd, repo root, repo's parent folder, then the data root (so a packaged install can be configured there). */
export const envPaths = (dataRoot = resolveDataRoot()): string[] => {
  const here = import.meta.dirname // packages/server/src
  return [path.resolve('.env'), path.resolve(here, '../../../.env'), path.resolve(here, '../../../../.env'), path.join(dataRoot, '.env')]
}

/** Load .env files in order. Never overrides vars already set. */
export function loadEnvFiles(dataRoot?: string, files = envPaths(dataRoot)): void {
  for (const f of files) {
    try {
      if (fs.existsSync(f)) process.loadEnvFile(f)
    } catch {
      /* unreadable .env: ignore */
    }
  }
}
/** The ones that are not in the data folder, which may name it (BOATHOUSE_DATA_ROOT): read before anything decides which folder that is. */
export function loadOuterEnv(dataRoot = resolveDataRoot()): void {
  const real = (d: string): string => { try { return fs.realpathSync(d) } catch { return path.resolve(d) } }
  loadEnvFiles(dataRoot, envPaths(dataRoot).filter((f) => real(path.dirname(f)) !== real(dataRoot))) // an app started from inside its bundle runs in the data folder
}

export const apiKey = (env: NodeJS.ProcessEnv = process.env): string | undefined =>
  env.ANTHROPIC_API_KEY || env.CLAUDE_KEY || undefined

/** Owner token: created on first start, 0600. */
export function ensureToken(dataRoot: string): string {
  const f = path.join(dataRoot, 'server.json')
  try {
    const t = JSON.parse(fs.readFileSync(f, 'utf8')).token
    if (typeof t === 'string' && t.length >= 32) return t
  } catch {
    /* create below */
  }
  const token = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(f, JSON.stringify({ token }), { mode: 0o600 })
  fs.chmodSync(f, 0o600)
  return token
}

/** The `tabs` command's own token (`cli.json`, 0600): an owner who cannot approve cards, change trust settings or mint a working pairing code (auth.ts). The owner token in server.json is never read by the command. */
export function ensureCliToken(dataRoot: string): string {
  const f = path.join(dataRoot, 'cli.json')
  try {
    const t = JSON.parse(fs.readFileSync(f, 'utf8')).token
    if (typeof t === 'string' && t.length >= 32) return t
  } catch {
    /* create below */
  }
  const token = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(f, JSON.stringify({ token }), { mode: 0o600 })
  fs.chmodSync(f, 0o600)
  return token
}
