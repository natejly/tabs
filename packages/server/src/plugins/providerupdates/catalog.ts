import fs from 'node:fs'
import { resolveClaudeCli } from '../claude-code/cli.js'
import { resolveCodex } from '../codex-cli/cli.js'
import { resolveCursor, INSTALL_HINT as CURSOR_INSTALL } from '../cursor-cli/cli.js'
import { resolveGrok, INSTALL_HINT as GROK_INSTALL } from '../grok-cli/cli.js'
import { findBinary } from '../acp-engine/agents.js'
import type { DriverId } from './compat.js'

/** Who put the CLI where it is, and so who may update it. */
export type Owner = 'brew' | 'npm' | 'pnpm' | 'bun' | 'volta' | 'self' | 'managed' | 'unknown'
export interface Plan { owner: Owner; /** The command line shown to the owner, always. */ display: string; /** Runs without a shell. */ argv?: string[]; /** Runs through `sh -c` (the vendor's installer script, a constant below). */ script?: string; /** Tabs does not own this install: show the command to copy. */ manual?: boolean }

export interface ProviderDef {
  id: DriverId
  name: string
  /** npm package: the source of "latest" and of the release time. */
  npm?: string
  /** Homebrew name and kind. */
  brew?: { name: string; cask?: boolean }
  /** The vendor's installer, run for "Set up". */
  install: { display: string; script?: string; argv?: string[] }
  /** The CLI's own updater, when it has one. */
  self?: string[]
  resolve(): string | undefined
  /** A copy Tabs downloads and keeps itself when the vendor's installer fails (Antigravity). Set by the plugin, which knows the data root. */
  managed?: { owns(bin: string): boolean; run(o: { onLine(l: string): void; signal: AbortSignal }): Promise<void> }
}

const sh = (script: string) => ({ display: script, script })
export const PROVIDERS: ProviderDef[] = [
  { id: 'claude', name: 'Claude Code', npm: '@anthropic-ai/claude-code', brew: { name: 'claude-code', cask: true }, install: sh('curl -fsSL https://claude.ai/install.sh | bash'), self: ['update'], resolve: () => resolveClaudeCli(undefined, { preferInstalled: true, bundled: () => undefined }) },
  { id: 'codex', name: 'Codex', npm: '@openai/codex', brew: { name: 'codex' }, install: { display: 'npm i -g @openai/codex', argv: ['npm', 'i', '-g', '@openai/codex'] }, resolve: () => resolveCodex() },
  { id: 'cursor', name: 'Cursor', install: sh(CURSOR_INSTALL), self: ['update'], resolve: () => resolveCursor() },
  // Google's own installer (T3 Code's vendor table); when it fails, or has no build for this Mac, the plugin's managed runtime download takes over. Unverified: no Google account here.
  { id: 'antigravity', name: 'Antigravity', install: sh('curl -fsSL https://antigravity.google/cli/install.sh | bash'), self: ['update'], resolve: () => findBinary('agy') },
  { id: 'grok', name: 'Grok', install: sh(GROK_INSTALL), self: ['update'], resolve: () => resolveGrok() },
]
export const byId = (id: string): ProviderDef | undefined => PROVIDERS.find((p) => p.id === id)

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
/** Owner from where the binary really lives: Homebrew's Cellar/Caskroom, a node package manager's global folder, or the CLI's own folder (~/.local, ~/.claude, ~/.cursor, ~/.grok). */
export function ownerOf(bin: string): Owner {
  const p = real(bin)
  if (/\/(Cellar|Caskroom)\//.test(p) || /^\/(opt\/homebrew|usr\/local|home\/linuxbrew\/\.linuxbrew)\/(bin|opt)\//.test(bin)) return 'brew'
  if (/\/\.bun\//.test(p)) return 'bun'
  if (/\/\.volta\//.test(p)) return 'volta'
  if (/\/pnpm\//.test(p)) return 'pnpm'
  if (/\/node_modules\//.test(p)) return 'npm'
  if (/\/\.(local|claude|cursor|grok)\//.test(p)) return 'self'
  return 'unknown'
}

/** The command that updates this install. `bin` is the resolved CLI, `owner` who owns it. A CLI Tabs cannot own gets a copyable command and `manual`. */
export function updatePlan(def: ProviderDef, bin: string, owner: Owner = ownerOf(bin)): Plan {
  const pkg = def.npm
  const mk = (argv: string[], o: Owner): Plan => ({ owner: o, argv, display: argv.join(' ') })
  if (owner === 'brew' && def.brew) return mk(['brew', 'upgrade', ...(def.brew.cask ? ['--cask'] : []), def.brew.name], 'brew')
  if (pkg && owner === 'npm') return mk(['npm', 'i', '-g', `${pkg}@latest`], 'npm')
  if (pkg && owner === 'pnpm') return mk(['pnpm', 'add', '-g', `${pkg}@latest`], 'pnpm')
  if (pkg && owner === 'bun') return mk(['bun', 'add', '-g', `${pkg}@latest`], 'bun')
  if (pkg && owner === 'volta') return mk(['volta', 'install', `${pkg}@latest`], 'volta')
  if (owner === 'self' && def.self) return { owner, argv: [bin, ...def.self], display: `${def.id === 'cursor' ? 'cursor-agent' : def.id} ${def.self.join(' ')}` }
  if (owner === 'self') return { owner, ...def.install }
  // unknown owner: the vendor's own installer is the one command that is right for any layout, but it may leave a second copy, so the owner runs it
  return { owner: 'unknown', manual: true, display: def.install.display, ...(def.install.script ? { script: def.install.script } : { argv: def.install.argv }) }
}
