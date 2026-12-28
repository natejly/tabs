import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { SETTINGS_PATHS, knownEngine, type CodeEngineId } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError } from '../../util.js'
import type { Rec } from './store.js'

/**
 * A coding engine other than Claude Code. It speaks the SDK's shape (an async stream of SDKMessage plus interrupt/close) so the runner, the cards, the approval
 * gate and the Computer tab need no second code path. Registered by its own plugin (plugins/codex-cli); the runner only knows this interface.
 */
export interface CodeEngine {
  id: CodeEngineId
  /** The first message of a new session carries this instead of Claude Code's approval-card hint. */
  hint: string
  /** For an engine that runs a command the owner configured: which one will run, for the Bot-start card (`name` and the command line). undefined = use the engine's label. */
  describe?(ctx: Ctx, model?: string): { name: string; runs: string } | undefined
  /** Turns only run when the owner started them (an agent's own sign-in may be a subscription). Checked again for every later message to the session. */
  attendedOnly?: boolean | ((ctx: Ctx, rec?: Pick<Rec, 'profile' | 'engine'>) => boolean | Promise<boolean>)
  /** false = the worker's sandbox cannot commit or push (Codex: .git read-only, no network), so a finish is done by Tabs itself (shipself.ts). Absent = true. */
  shipsItself?: boolean
  /** The agent can make its own git worktree and Tabs follows it (Claude Code's EnterWorktree). Absent = it cannot: a new session gets a worktree from Tabs (runner.defaultWorkspace). */
  makesOwnWorktree?: boolean
  /** The engine makes the agent ask before tools run (so Ask first / Review / Act mean something). false = the agent decides. */
  enforcesAsk: boolean
  /** This engine's query hands the session's own tool host (browsermcp.ts) to its CLI as the one MCP server it adds. Absent = the session gets no host: say yes only when the CLI can take it for one session without loading anything else (docs/<engine>.md). */
  hostTools?: boolean
  /** The CLI has a faster service speed the session can switch to (`fast` on a model switch, modelswitch.ts). Absent = no Speed control. */
  fast?: boolean
  /** Installed, turned on and signed in ("onboarded"), and the models it can run: what the Continue on menu lists. Read-only: never starts a session or a model call. Missing = judged by `admit` alone, with no model list. */
  status?(ctx: Ctx): Promise<EngineStatus>
  /** Cheap and sync (stat only): which binary would run and when it changed. When it differs from the last look the start box's cached engine list is refreshed (an engine installed, removed or updated). */
  fingerprint?(ctx: Ctx): string
  /** The CLI can also run on another paired computer (daemon over the bridge, remoteengine.ts): that computer's own binary and sign-in. */
  runsRemote?: boolean
  /** The binary's bare name on that computer (never user input: it goes into a probe script) and the sentence for when it is not there. */
  remoteBin?: string
  remoteMissing?(machine: string): string
  /** Throws an HttpError when the engine cannot take a session right now (plugin off, CLI missing). Sync and cheap. `remote`: it runs on another computer, so only the plugin switch is checked here (the CLI is not looked for on this server). */
  admit(ctx: Ctx, o?: { remote?: boolean }): void
  /** `options.canUseTool` is the approval gate and must be asked before any tool runs. */
  query(ctx: Ctx, rec: Rec, o: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query
  /** Is this pid one of the engine's own processes? Guards pid reuse when boot recovery reaps what a crashed server left behind. */
  isProcess(pid: number): boolean
  /** How boot recovery ends such a process (default: SIGTERM to its group). An engine whose server can hang past SIGTERM says SIGKILL here. */
  kill?(pid: number): void
}

/** Filled by the plugin that owns the approval policy (claude-code). An engine whose agent decides what it asks asks it, after the fact, whether a call it did not ask about is one the policy would always have wanted a card for: a reason in plain words, or undefined. */
export const afterTheFact: { needsHuman?: (ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>) => string | undefined } = {}

const engines = new Map<string, CodeEngine>()
export const registerEngine = (e: CodeEngine): void => void engines.set(e.id, e)
/** The engine a record runs on; undefined for Claude Code (the built-in path). */
export const engineFor = (s: { engine?: CodeEngineId }): CodeEngine | undefined => (s.engine && s.engine !== 'claude-code' ? engines.get(s.engine) : undefined)

/** Can the worker commit and push on its own? Only an engine that says `shipsItself: false` cannot. */
export const shipsItself = (s: { engine?: CodeEngineId }): boolean => engineFor(s)?.shipsItself !== false

const DEFAULT_KEY = 'claude-code:default-engine'
const LEGACY_KEY = 'opencode:config' // the removed OpenCode plugin held this switch; read-only fallback, the row itself is left alone
const readEngine = (raw: string | undefined, field: string | null): CodeEngineId | undefined => {
  if (!raw) return undefined
  try { const j = JSON.parse(raw); return knownEngine(field ? j?.[field] : j) } catch { return undefined }
}
/** The global default for new sessions (Settings > Coding). A removed engine's id reads as unset. */
export const defaultEngine = (ctx: Ctx): CodeEngineId | undefined => readEngine(kvGet(ctx.db, DEFAULT_KEY), null) ?? readEngine(kvGet(ctx.db, LEGACY_KEY), 'defaultEngine')
export const setDefaultEngine = (ctx: Ctx, e: CodeEngineId): void => kvSet(ctx.db, DEFAULT_KEY, JSON.stringify(e))

/** The Bot's own choice, else the global default, else Claude Code. Throws when the chosen engine is not available: a session never silently runs on another engine. */
export function pickEngine(ctx: Ctx, agentId: string, o?: { remote?: boolean }): CodeEngineId {
  const id = knownEngine(ctx.agents.get(agentId)?.codingEngine) ?? defaultEngine(ctx) ?? 'claude-code'
  if (id === 'claude-code') return id
  const e = engines.get(id)
  if (!e) throw new HttpError(409, `The ${id} engine is not available. Change this Bot's coding engine (Bot settings), or the default in ${SETTINGS_PATHS.codingAgents}.`)
  e.admit(ctx, o) // `remote`: the session will run on another computer, where the CLI is checked instead
  return id
}

/** Readiness as the New tab and the Continue menu need it: installed, turned on and signed in, with the engine's own models and, when not ready, a plain sentence for the owner. */
export interface EngineStatus { ready: boolean; hint?: string; models: { id: string; label: string; isDefault?: boolean; resolved?: string; group?: string }[] }
export const registeredEngines = (): CodeEngine[] => [...engines.values()]
export const registeredEngine = (id: CodeEngineId): CodeEngine | undefined => engines.get(id)
