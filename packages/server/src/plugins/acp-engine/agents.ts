import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'

/** Command templates only. Nothing here installs or downloads anything: an agent that is not on the owner's PATH shows "not installed". */
export const PRESETS = [
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', args: ['--experimental-acp'] },
  { id: 'opencode', label: 'OpenCode (native acp)', command: 'opencode', args: ['acp'] },
  { id: 'claude-agent-acp', label: 'claude-agent-acp', command: 'claude-agent-acp', args: [] as string[] },
  { id: 'codex-acp', label: 'codex-acp', command: 'codex-acp', args: [] as string[] },
  { id: 'grok', label: 'Grok', command: 'grok', args: ['agent', 'stdio'] }, // ponytail: launch args not confirmed against a real Grok install; edit via a custom entry if they differ
  { id: 'kiro', label: 'Kiro', command: 'kiro-cli', args: ['acp'] },
] as const
export type PresetId = (typeof PRESETS)[number]['id']
export const PRESET_IDS = PRESETS.map((p) => p.id) as [PresetId, ...PresetId[]]
export const MAX_AGENTS = 12
export const SETTINGS_ID = 'acp-engine'

/** What is stored: a preset (its command is the template's, never the stored text) or a custom local command line. */
export const AgentEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  preset: z.enum(PRESET_IDS).optional(),
  name: z.string().trim().max(60).optional(),
  command: z.string().trim().max(500).optional(),
  enabled: z.boolean(),
}).refine((a) => a.preset || (a.command && !/[\r\n\0]/.test(a.command)), 'A custom agent needs a command')
export type StoredAgent = z.infer<typeof AgentEntry>
export const AgentList = z.array(AgentEntry).max(MAX_AGENTS)

export interface ResolvedAgent { id: string; /** The owner's own display name, if any. */ name?: string; /** A custom entry's command line as typed. */ line?: string; label: string; command: string; args: string[]; preset?: PresetId; enabled: boolean }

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
  if (p) return { id: a.id, ...(a.name ? { name: a.name } : {}), label: a.name || p.label, command: p.command, args: [...p.args], preset: p.id, enabled: a.enabled }
  const argv = splitCommand(a.command ?? '')
  return argv.length ? { id: a.id, ...(a.name ? { name: a.name } : {}), line: a.command, label: a.name || path.basename(argv[0]!), command: argv[0]!, args: argv.slice(1), enabled: a.enabled } : undefined
}

/** The configured list, invalid entries dropped. Stored as JSON text in settings.plugins['acp-engine'].agents. */
export function readAgents(ctx: Ctx): ResolvedAgent[] {
  let raw: unknown = []
  try { raw = JSON.parse(String(ctx.settings.pluginSetting(SETTINGS_ID, 'agents') ?? '[]')) } catch { /* empty */ }
  const list = Array.isArray(raw) ? raw.flatMap((x) => { const r = AgentEntry.safeParse(x); return r.success ? [r.data] : [] }) : []
  const out = list.flatMap((a) => resolveEntry(a) ?? []).slice(0, MAX_AGENTS)
  known = out
  return out
}

export function writeAgents(ctx: Ctx, input: unknown): ResolvedAgent[] {
  const list = AgentList.parse(input)
  const ids = new Set(list.map((a) => a.id))
  if (ids.size !== list.length) throw new Error('Duplicate agent id')
  const clean = list.map((a) => (a.preset ? { id: a.id, preset: a.preset, ...(a.name ? { name: a.name } : {}), enabled: a.enabled } : { id: a.id, ...(a.name ? { name: a.name } : {}), command: a.command, enabled: a.enabled }))
  ctx.settings.put({ plugins: { [SETTINGS_ID]: { agents: JSON.stringify(clean) } } })
  return readAgents(ctx)
}
export const newId = (): string => `a-${randomBytes(4).toString('hex')}`

// Pid-reuse guard for boot recovery: the basenames of the commands the owner configured.
let known: ResolvedAgent[] = []
export const knownCommandWords = (): string[] => [...new Set([...PRESETS.map((p) => p.command), ...known.flatMap((a) => [a.command, ...a.args.filter((x) => !x.startsWith('-'))])].map((x) => path.basename(x)))]

const exe = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
const cache = new Map<string, { at: number; path: string | undefined }>()

/** Where the command is on this machine, or undefined = not installed. PATH, the usual install dirs (a packaged app has a minimal PATH), then the owner's login shell. Never installs anything. */
export function findBinary(command: string, fresh = false, quick = false): string | undefined {
  if (path.isAbsolute(command) || command.includes('/')) return exe(command) ? command : undefined
  const hit = quick ? undefined : cache.get(command)
  if (!fresh && hit && Date.now() - hit.at < 30_000) return hit.path
  const home = os.homedir()
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.opencode/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.bun/bin')].filter(Boolean)
  let found = dirs.map((d) => path.join(d, command)).find(exe)
  if (!found && !quick && !offline() && /^[\w.-]+$/.test(command)) {
    try { const p = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', `command -v ${command}`], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop(); if (p && path.isAbsolute(p) && exe(p)) found = p } catch { /* not installed */ }
  }
  if (!quick) cache.set(command, { at: Date.now(), path: found })
  return found
}
export const NOT_INSTALLED = (label: string): string => `${label} is not installed on this Mac. Install it yourself, then try again. Boathouse never installs agents.`

/**
 * Which configured agent a session runs: its recorded name (an id, a preset id or a display name, from "use gemini for this"), else the first enabled one.
 * A word that matches nothing is an error, never a silent swap to another agent.
 */
export function pickAgent(list: ResolvedAgent[], word: string | undefined): ResolvedAgent | { error: string } {
  const on = list.filter((a) => a.enabled)
  const w = word?.trim().toLowerCase()
  if (w && w !== 'acp') {
    const hit = on.find((a) => a.id === w || a.preset === w || a.label.toLowerCase() === w) ?? on.find((a) => a.label.toLowerCase().includes(w))
    if (hit) return hit
    const off = list.find((a) => a.preset === w || a.label.toLowerCase() === w)
    return { error: off ? `${off.label} is switched off in Settings > Models > Other agents.` : `No "${w}" agent is set up. Add it in Settings > Models > Other agents.` }
  }
  return on[0] ?? { error: 'No other agent is set up. Add one in Settings > Models > Other agents.' }
}
