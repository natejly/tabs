import { SETTINGS_PATHS } from '@boathouse/protocol'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { checkPiArgs, checkSignIn, isProfile, signInEnv, type ProfileId } from './profiles.js'

/** Command templates only. Claude Code and Codex are not here on purpose: the built-in engines give them real approvals. Nothing here installs or downloads anything: an agent that is not on the owner's PATH shows "not installed". */
export const PRESETS = [
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', args: ['--experimental-acp'] },
  { id: 'opencode', label: 'OpenCode (native acp)', command: 'opencode', args: ['acp'] },
  // UNVERIFIED: the Grok args below were not confirmed against a real Grok install (no public doc found); use a custom entry if they differ.
  { id: 'grok', label: 'Grok', command: 'grok', args: ['agent', 'stdio'] },
  { id: 'kiro', label: 'Kiro', command: 'kiro-cli', args: ['acp', '--agent-engine=v3', '--auth-method=cli'] },
  // Vendor profiles (profiles.ts). UNVERIFIED: built against a fake agent; the commands follow each vendor's docs and were never run against the real thing.
  { id: 'antigravity', label: 'Antigravity', command: 'agy', args: ['acp'] },
  { id: 'pi', label: 'Pi', command: 'pi-acp', args: [] },
  { id: 'muse', label: 'Muse Code', command: 'muse', args: ['acp'] },
  { id: 'fx', label: 'fx', command: 'fx', args: ['acp'] },
] as const
export type PresetId = (typeof PRESETS)[number]['id']
export const PRESET_IDS = PRESETS.map((p) => p.id) as [PresetId, ...PresetId[]]
export const MAX_AGENTS = 12

/** What is stored: a preset (its command is the template's, never the stored text) or a custom local command line. */
export const AgentEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  preset: z.enum(PRESET_IDS).optional(),
  name: z.string().trim().max(60).optional(),
  command: z.string().trim().max(500).optional(),
  /** Antigravity only: the sign-in method, and the Google Cloud project and location some methods pass to agy. */
  signIn: z.string().max(20).optional(),
  project: z.string().trim().max(63).optional(),
  location: z.string().trim().max(63).optional(),
  /** Pi only: extra launch arguments, checked by checkPiArgs. */
  launchArgs: z.string().trim().max(300).optional(),
  enabled: z.boolean(),
}).refine((a) => a.preset || (a.command && !/[\r\n\0]/.test(a.command)), 'A custom agent needs a command')
export type StoredAgent = z.infer<typeof AgentEntry>
export const AgentList = z.array(AgentEntry).max(MAX_AGENTS)

export interface ResolvedAgent { id: string; profile?: ProfileId; signIn?: string; project?: string; location?: string; launchArgs?: string; /** Environment the profile adds (agy's project and location). */ env?: Record<string, string>; /** The owner's own display name, if any. */ name?: string; /** A custom entry's command line as typed. */ line?: string; label: string; command: string; args: string[]; preset?: PresetId; enabled: boolean }

/** Split a command line into argv. Quotes group words; nothing is expanded and no shell runs. */
export function splitCommand(line: string): string[] {
  const out: string[] = []
  let cur = '', q = '', has = false
  for (const ch of line.trim()) {
    if (q) { if (ch === q) q = ''; else cur += ch } else if (ch === '"' || ch === "'") { q = ch; has = true } else if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false } else cur += ch
  }
  if (cur || has) out.push(cur)
  return out
}

export function resolveEntry(a: StoredAgent): ResolvedAgent | undefined {
  const p = a.preset && PRESETS.find((x) => x.id === a.preset)
  if (p) {
    const profile = isProfile(p.id) ? p.id : undefined
    const extra = profile === 'pi' && a.launchArgs ? splitCommand(a.launchArgs) : []
    const env = profile === 'antigravity' ? signInEnv(a) : {}
    return { id: a.id, ...(a.name ? { name: a.name } : {}), label: a.name || p.label, command: p.command, args: [...p.args, ...extra], preset: p.id, enabled: a.enabled, ...(profile ? { profile } : {}), ...(profile === 'antigravity' && a.signIn ? { signIn: a.signIn, ...(a.project ? { project: a.project } : {}), ...(a.location ? { location: a.location } : {}) } : {}), ...(profile === 'pi' && a.launchArgs ? { launchArgs: a.launchArgs } : {}), ...(Object.keys(env).length ? { env } : {}) }
  }
  const argv = splitCommand(a.command ?? '')
  return argv.length ? { id: a.id, ...(a.name ? { name: a.name } : {}), line: a.command, label: a.name || path.basename(argv[0]!), command: argv[0]!, args: argv.slice(1), enabled: a.enabled } : undefined
}

/**
 * The agent list lives in this plugin's own collection, which only the owner-only /api/acp/agents route writes. It is NOT in settings.plugins: the generic settings
 * API accepts a PUT from a paired device, and these entries become commands run as the owner. Every read re-validates with the write rules.
 */
const LIST_ID = 'list'
const list = (ctx: Ctx) => ctx.store<{ id: string; agents: unknown }>('acp_agents')
/** A custom command's program is a bare name looked up on PATH, or an absolute path: never relative (a relative one would resolve against whatever the server's cwd is). */
/** The first thing wrong with a stored entry's profile fields, in the owner's words. */
export function profileError(a: StoredAgent): string | undefined {
  const sets = a.signIn !== undefined || !!a.project || !!a.location
  if (sets && a.preset !== 'antigravity') return 'A sign-in method only goes with Antigravity.'
  if (a.launchArgs && a.preset !== 'pi') return 'Launch arguments only go with Pi.'
  if (a.preset === 'antigravity') return checkSignIn(a)
  if (a.preset === 'pi' && a.launchArgs) return checkPiArgs(splitCommand(a.launchArgs))
  return undefined
}
const customOk = (a: StoredAgent): boolean => {
  if (a.preset) return !profileError(a)
  const p = splitCommand(a.command ?? '')[0]
  return !!p && (BARE.test(p) || (p.startsWith('/') && p.length <= 500 && !/[\u0000-\u001f\u007f]/.test(p) && !p.split('/').includes('..')))
}
const BARE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const entries = (raw: unknown): StoredAgent[] => (Array.isArray(raw) ? raw : []).flatMap((x) => { const r = AgentEntry.safeParse(x); return r.success && customOk(r.data) ? [r.data] : [] }).slice(0, MAX_AGENTS)

export function readAgents(ctx: Ctx): ResolvedAgent[] {
  let doc: { agents?: unknown } | undefined
  try { doc = list(ctx).get(LIST_ID) } catch { /* no store */ }
  const seen = new Set<string>()
  const out = entries(doc?.agents).filter((a) => !seen.has(a.id) && !!seen.add(a.id)).flatMap((a) => resolveEntry(a) ?? [])
  return out
}

export function writeAgents(ctx: Ctx, input: unknown): ResolvedAgent[] {
  const parsed = AgentList.parse(input)
  if (new Set(parsed.map((a) => a.id)).size !== parsed.length) throw new Error('Duplicate agent id')
  for (const a of parsed) { const e = profileError(a); if (e) throw new Error(e) }
  if (parsed.some((a) => !customOk(a))) throw new Error('A custom command must start with a program name or an absolute path')
  const clean = parsed.map((a) => (a.preset ? { id: a.id, preset: a.preset, ...(a.name ? { name: a.name } : {}), ...(a.signIn ? { signIn: a.signIn } : {}), ...(a.project ? { project: a.project } : {}), ...(a.location ? { location: a.location } : {}), ...(a.launchArgs ? { launchArgs: a.launchArgs } : {}), enabled: a.enabled } : { id: a.id, ...(a.name ? { name: a.name } : {}), command: a.command, enabled: a.enabled }))
  list(ctx).put({ id: LIST_ID, agents: clean })
  return readAgents(ctx)
}
export const newId = (): string => `a-${randomBytes(4).toString('hex')}`

// Boot recovery: the exact executable each agent process was started with, kept by pid in its own collection so a restart can still tell an agent from a reused pid.
let store: Ctx | undefined
export const bindCtx = (ctx: Ctx): void => void (store = ctx)
interface PidRec { id: string; exe: string; /** The full command line `ps` showed once the process was up: a script with a `#!/usr/bin/env node` line shows as `node <script> ...`. */ cmdline?: string }
const pids = (ctx: Ctx) => ctx.store<PidRec>('acp_pids')
const psCmd = (pid: number): Promise<string | undefined> => new Promise((resolve) => { try { execFile('ps', ['-o', 'command=', '-p', String(pid)], { timeout: 2000, encoding: 'utf8', killSignal: 'SIGKILL' }, (e, out) => resolve(e ? undefined : String(out).trim() || undefined)) } catch { resolve(undefined) } })
export const OBSERVE_MS = 400
/** Record the executable at spawn, then (once an interpreter has had time to exec) the full command line as `ps` shows it. The returned promise settles after that observation. */
export async function rememberPid(ctx: Ctx, pid: number, exe: string, observeMs = OBSERVE_MS): Promise<void> {
  try { pids(ctx).put({ id: String(pid), exe }) } catch { return } // recovery is best effort
  await new Promise((r) => { const t = setTimeout(r, observeMs); t.unref() })
  const cmdline = await psCmd(pid)
  if (cmdline) try { if (pids(ctx).get(String(pid))) pids(ctx).put({ id: String(pid), exe, cmdline }) } catch { /* ignore */ }
}
export function forgetPid(ctx: Ctx, pid: number): void { try { pids(ctx).del(String(pid)) } catch { /* ignore */ } }
/** Does this process line belong to the agent recorded for the pid? The exact executable, or the exact command line observed after spawn. No record = no (boot recovery leaves it alone). */
export function isRecordedProcess(pid: number, line: string): boolean {
  let r: PidRec | undefined
  try { r = store ? pids(store).get(String(pid)) : undefined } catch { /* none */ }
  if (!r) return false
  const l = line.trim()
  const want = r.cmdline ?? r.exe // the full line seen after spawn when there is one: `node <script>` names the script, where the interpreter alone would match any node process
  return l === want || l.startsWith(`${want} `)
}

const exe = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
/** A copy Tabs keeps itself (Antigravity's managed runtime), used only when the command is on no PATH. Set at boot by the plugin that owns the download. */
const fallbacks = new Map<string, () => string | undefined>()
export const registerFallbackBinary = (command: string, find: () => string | undefined): void => void fallbacks.set(command, find)
const shellHits = new Map<string, { at: number; path: string | undefined }>()
const SHELL_TTL = 5 * 60_000
const searchDirs = (): string[] => { const home = os.homedir(); return [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.opencode/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.bun/bin')].filter(Boolean) }
/** Sync: an absolute path, PATH and the usual install dirs, plus whatever the login shell already found (the async lookup fills that cache). Never spawns anything. */
export function findBinary(command: string): string | undefined {
  if (path.isAbsolute(command)) return exe(command) ? command : undefined
  if (!BARE.test(command)) return undefined
  const hit = searchDirs().map((d) => path.join(d, command)).find(exe)
  if (hit) return hit
  const own = fallbacks.get(command)?.()
  if (own && exe(own)) return own
  const c = shellHits.get(command)
  return c && Date.now() - c.at < SHELL_TTL ? c.path : undefined
}
/** Async: the same, then one login shell (`-lc`, not interactive: no rc file prompts or output) for a PATH the app was not started with. Cached; never installs anything. */
export async function findBinaryAsync(command: string, fresh = false): Promise<string | undefined> {
  const quick = findBinary(command)
  if (quick || path.isAbsolute(command) || offline() || !BARE.test(command)) return quick
  const c = shellHits.get(command)
  if (!fresh && c && Date.now() - c.at < SHELL_TTL) return c.path
  const found = await new Promise<string | undefined>((resolve) => {
    try {
      execFile(process.env.SHELL || '/bin/zsh', ['-lc', `command -v ${command}`], { timeout: 3000, encoding: 'utf8', killSignal: 'SIGKILL' }, (err, out) => {
        const p = err ? undefined : String(out).trim().split('\n').pop()
        resolve(p && path.isAbsolute(p) && exe(p) ? p : undefined)
      })
    } catch { resolve(undefined) }
  })
  shellHits.set(command, { at: Date.now(), path: found })
  return found
}
export const NOT_INSTALLED = (label: string): string => `${label} is not installed on this Mac. Install it yourself, then try again. Tabs never installs agents.`

/** A session's model word: the agent, then optionally `/` and one of its sub-choices (a Kiro agent, an fx backend and model). */
export function splitModel(word: string | undefined): { word: string; sub?: string } {
  const t = (word ?? '').trim(); const i = t.indexOf('/')
  return i < 0 ? { word: t.toLowerCase() } : { word: t.slice(0, i).toLowerCase(), sub: t.slice(i + 1) || undefined }
}
/**
 * Which configured agent a session runs: its recorded name (an id, a preset id or a display name, from "use gemini for this"), else the first enabled one.
 * A word that matches nothing is an error, never a silent swap to another agent.
 */
export function pickAgent(list: ResolvedAgent[], word: string | undefined): ResolvedAgent | { error: string } {
  const on = list.filter((a) => a.enabled)
  const w = splitModel(word).word
  if (w && w !== 'acp') {
    // Exact matches only: the id, the preset, the whole label, or one whole word of the label. A substring ("gem" in "Gemini") never picks an agent.
    const words = (a: ResolvedAgent): string[] => a.label.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
    const exact = (a: ResolvedAgent): boolean => a.id === w || a.preset === w || a.label.toLowerCase() === w
    const hit = on.find(exact) ?? on.find((a) => words(a).includes(w))
    if (hit) return hit
    const off = list.find((a) => exact(a) || words(a).includes(w))
    return { error: off ? `${off.label} is switched off in ${SETTINGS_PATHS.engineSetup}.` : `No "${w.slice(0, 40)}" agent is set up. Add it in ${SETTINGS_PATHS.engineSetup}.` }
  }
  return on[0] ?? { error: `No other agent is set up. Add one in ${SETTINGS_PATHS.engineSetup}.` }
}
