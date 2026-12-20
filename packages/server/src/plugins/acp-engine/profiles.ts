import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AcpProfileView, PermissionStep } from '@boathouse/protocol'

/**
 * Vendor profiles on the ACP engine (Antigravity, Pi, Kiro, Muse, fx). A profile only adds data and small pure rules: which sign-in methods and permission modes the vendor has,
 * which launch arguments are refused, and which sub-choices (Kiro's agents, fx's backends) the model picker lists. Built against fake agents: none of it ran against the real vendor.
 */
export type ProfileId = 'antigravity' | 'pi' | 'kiro' | 'muse' | 'fx'
export const PROFILE_IDS: readonly ProfileId[] = ['antigravity', 'pi', 'kiro', 'muse', 'fx']
export const isProfile = (id: string | undefined): id is ProfileId => !!id && (PROFILE_IDS as readonly string[]).includes(id)

type SignIn = NonNullable<AcpProfileView['signInMethods']>[number]
/** What to set for a Tabs approval step: a session option (`session/set_config_option`) or a mode picked by name from the agent's own list. Absent = leave the agent's mode. */
export type ModeRule = { option?: { id: string; value: string }; mode?: RegExp }
interface Profile { note: string; modes: string[]; signIn?: SignIn[]; launchArgs?: boolean; /** Extension dialogs (select, confirm, input, editor) are answered through question cards. */ dialogs?: boolean; mode?(step: PermissionStep): ModeRule }

export const PROFILES: Record<ProfileId, Profile> = {
  antigravity: {
    note: 'Models and thinking levels come from your Antigravity account. Tabs never stores a key: sign in with agy in Terminal.',
    modes: [],
    signIn: [
      { id: 'google', label: 'Google account', hint: 'Run agy in Terminal and sign in with your Google account.' },
      { id: 'enterprise', label: 'Gemini Enterprise', hint: 'Sign in in the browser; the project and location below are passed to agy.', needsProject: true },
      { id: 'api-key', label: 'Gemini API key', hint: 'Run agy in Terminal and enter the key there. Tabs does not keep it.' },
      { id: 'vertex', label: 'Agent Platform / Vertex AI', hint: 'Uses Application Default Credentials; the project and location below are passed to agy.', needsProject: true },
    ],
  },
  pi: {
    note: 'Keeps Pi\'s own models, login and extensions. Extension dialogs show as question cards. Auto is not supported: it behaves as Supervised.',
    modes: ['Supervised', 'Full access'],
    launchArgs: true,
    dialogs: true,
    mode: (s) => ({ mode: s === 'act' ? /full|yolo|bypass/i : /supervis|ask|default/i }),
  },
  kiro: {
    note: 'Only Supervised and Full access are offered. Supervised also asks you to review the files a turn changed. Pick a Kiro agent (Spec, Plan or your own) with the model picker.',
    modes: ['Supervised', 'Full access'],
    mode: (s) => ({ option: { id: 'autopilot', value: s === 'act' ? 'on' : 'off' } }),
  },
  muse: {
    note: 'Sign in with muse login in Terminal. Modes are Supervised, Auto (Muse\'s own reviewer) and Full access. Rewind is not supported.',
    modes: ['Supervised', 'Auto', 'Full access'],
    mode: (s) => ({ mode: s === 'act' ? /full|yolo|bypass/i : s === 'review' ? /auto/i : /supervis|ask|default/i }),
  },
  fx: {
    note: 'Uses the fx login on this Mac. Each fx backend is its own heading in the model picker; a signed-out backend shows its login command.',
    modes: ['Supervised', 'Auto', 'Full access'],
    mode: (s) => ({ option: { id: 'mode', value: s === 'act' ? 'full-access' : s === 'review' ? 'auto' : 'supervised' } }),
  },
}

export const profileView = (id: ProfileId): AcpProfileView => { const p = PROFILES[id]; return { ...(p.signIn ? { signInMethods: p.signIn } : {}), modes: p.modes, note: p.note, ...(p.launchArgs ? { launchArgs: true } : {}) } }
export const modeRule = (id: ProfileId | undefined, step: PermissionStep): ModeRule | undefined => (id ? PROFILES[id].mode?.(step) : undefined)
export const wantsDialogs = (id: ProfileId | undefined): boolean => !!id && !!PROFILES[id].dialogs

/** The mode id to set from the agent's own list, by name. Undefined = nothing matched: the agent keeps its mode (the leak detector still watches). */
export function pickMode(rule: ModeRule | undefined, offered: { id?: string; name?: string }[] | undefined): string | undefined {
  if (!rule?.mode) return undefined
  const hit = (offered ?? []).find((m) => rule.mode!.test(`${m.name ?? ''} ${m.id ?? ''}`))
  return hit?.id
}

// ---- Antigravity: sign-in method and its environment ----
const CLOUD = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,62}$/
export function checkSignIn(a: { signIn?: string; project?: string; location?: string }): string | undefined {
  if (a.signIn === undefined && !a.project && !a.location) return undefined
  const m = PROFILES.antigravity.signIn!.find((x) => x.id === a.signIn)
  if (!m) return 'Pick one of the listed sign-in methods.'
  if (!m.needsProject && (a.project || a.location)) return 'A project and location only go with Gemini Enterprise or Vertex AI.'
  if (a.project && !CLOUD.test(a.project)) return 'The project id has characters Google Cloud does not allow.'
  if (a.location && !CLOUD.test(a.location)) return 'The location has characters Google Cloud does not allow.'
  if (a.signIn === 'enterprise' && !(a.project && a.location)) return 'Gemini Enterprise needs a project and a location.'
  return undefined
}
/** Environment for agy by method. Ambient Google variables never decide the method: the child env is scrubbed, then only these are added. */
export function signInEnv(a: { signIn?: string; project?: string; location?: string }): Record<string, string> {
  const e: Record<string, string> = {}
  if (a.signIn === 'vertex') e.GOOGLE_GENAI_USE_VERTEXAI = 'true'
  if (a.signIn === 'enterprise' || a.signIn === 'vertex') { if (a.project) e.GOOGLE_CLOUD_PROJECT = a.project; if (a.location) e.GOOGLE_CLOUD_LOCATION = a.location }
  return e
}

// ---- Pi: launch arguments that change how Pi runs are refused ----
/** Flags that change Pi's execution mode or pick its session: Tabs manages both. */
const PI_BLOCKED = new Set(['--mode', '--print', '-p', '--rpc', '--acp', '--session', '--session-dir', '--continue', '-c', '--resume', '-r', '--no-session', '--fork', '--export', '--list-models', '--help', '-h', '--version', '-v'])
export function checkPiArgs(argv: string[]): string | undefined {
  const flags = argv.filter((x) => x.startsWith('-')).map((x) => x.split('=')[0]!)
  const bad = flags.find((f) => PI_BLOCKED.has(f))
  if (bad) return `${bad} changes how Pi runs, and Tabs manages that. Remove it.`
  if (flags.includes('--provider') !== flags.includes('--model')) return '--provider and --model go together. Add the other one or remove it.'
  return undefined
}

// ---- model picker groups ----
export interface SubModel { id: string; label: string; group: string }
const run = (bin: string, args: string[], ms = 3000): Promise<string | undefined> => new Promise((r) => { try { execFile(bin, args, { timeout: ms, encoding: 'utf8', killSignal: 'SIGKILL' }, (e, out) => r(e ? undefined : String(out))) } catch { r(undefined) } })
export const FX_BACKENDS = [
  { id: 'gateway', name: 'Vercel AI Gateway', login: 'fx login' },
  { id: 'google', name: 'Google', login: 'fx login google' },
  { id: 'codex', name: 'Codex subscription', login: 'fx login codex' },
  { id: 'grok', name: 'Grok subscription', login: 'fx login grok' },
] as const
export const SIGNED_OUT = ':signed-out'

/** `fx models --json`, read leniently: a list of { id, name?, provider? } or an object keyed by backend. Anything else lists nothing. */
export function parseFxModels(raw: unknown): Record<string, { id: string; label: string }[]> {
  const out: Record<string, { id: string; label: string }[]> = {}
  const add = (b: unknown, m: unknown): void => {
    const o = m && typeof m === 'object' ? (m as Record<string, unknown>) : { id: m }
    const id = typeof o.id === 'string' ? o.id : typeof o.slug === 'string' ? o.slug : ''
    const backend = String(b ?? o.provider ?? o.backend ?? '')
    if (!id || !/^[a-z0-9_-]{1,40}$/i.test(backend) || id.length > 100) return
    ;(out[backend] ??= []).push({ id, label: typeof o.name === 'string' && o.name ? o.name.slice(0, 80) : id })
  }
  if (Array.isArray(raw)) raw.forEach((m) => add(undefined, m))
  else if (raw && typeof raw === 'object') for (const [b, ms] of Object.entries(raw)) if (Array.isArray(ms)) ms.forEach((m) => add(b, m))
  return out
}
/** Which backends `fx status --json` calls signed out. Unreadable = none are marked. */
export function parseFxSignedOut(raw: unknown): Set<string> {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { providers?: unknown }).providers) ? (raw as { providers: unknown[] }).providers : []
  return new Set(list.flatMap((p) => { const o = p as { id?: unknown; signedIn?: unknown }; return typeof o?.id === 'string' && o.signedIn === false ? [o.id] : [] }))
}
export const fxSubModels = (models: Record<string, { id: string; label: string }[]>, signedOut: Set<string>): SubModel[] =>
  FX_BACKENDS.flatMap((b): SubModel[] => signedOut.has(b.id)
    ? [{ id: `${b.id}${SIGNED_OUT}`, label: `Signed out: run ${b.login} in Terminal`, group: b.name }]
    : [{ id: `${b.id}:default`, label: 'Default', group: b.name }, ...(models[b.id] ?? []).map((m) => ({ id: `${b.id}:${m.id}`, label: m.label, group: b.name }))])
export const fxLogin = (sub: string): string | undefined => { const b = FX_BACKENDS.find((x) => sub === `${x.id}${SIGNED_OUT}`); return b?.login }

export const KIRO_BUILTIN = [{ id: 'spec', label: 'Spec' }, { id: 'plan', label: 'Plan' }]
export function kiroSubModels(home = os.homedir()): SubModel[] {
  let names: string[] = []
  try { names = fs.readdirSync(path.join(home, '.kiro', 'agents')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(n)).slice(0, 50) } catch { /* no custom agents */ }
  return [...KIRO_BUILTIN.map((b) => ({ id: b.id, label: b.label, group: 'Built-in agents' })), ...names.filter((n) => !KIRO_BUILTIN.some((b) => b.id === n.toLowerCase())).map((n) => ({ id: n, label: n, group: 'Your agents' }))]
}

const cache = new Map<string, { at: number; v: SubModel[] }>()
/** The picker's sub-choices for one profile agent. Read-only listings, 3 s each, cached for a minute; never anything that signs in or installs. */
export async function subModels(profile: ProfileId | undefined, bin: string, home = os.homedir()): Promise<SubModel[]> {
  if (profile !== 'kiro' && profile !== 'fx') return []
  const hit = cache.get(`${profile}:${bin}`)
  if (hit && Date.now() - hit.at < 60_000) return hit.v
  let v: SubModel[]
  if (profile === 'kiro') v = kiroSubModels(home)
  else {
    const j = async (a: string[]): Promise<unknown> => { try { return JSON.parse((await run(bin, a)) ?? 'null') } catch { return null } }
    v = fxSubModels(parseFxModels(await j(['models', '--json'])), parseFxSignedOut(await j(['status', '--json'])))
  }
  cache.set(`${profile}:${bin}`, { at: Date.now(), v })
  return v
}

/** What a sub-choice sets on the new session: Kiro's agent is its `mode` option; fx's backend and model are its `provider` and `model` options. */
export function subOptions(profile: ProfileId | undefined, sub: string | undefined): { id: string; value: string }[] {
  if (!sub) return []
  if (profile === 'kiro') return [{ id: 'mode', value: sub }]
  if (profile === 'fx') { const [b, ...m] = sub.split(':'); const model = m.join(':'); return [{ id: 'provider', value: b! }, ...(model && model !== 'default' ? [{ id: 'model', value: model }] : [])] }
  return []
}
