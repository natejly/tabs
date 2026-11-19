import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { CodeEngineId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { Rec } from './store.js'

/**
 * A coding engine other than Claude Code. It speaks the SDK's shape (an async stream of SDKMessage plus interrupt/close) so the runner, the cards, the approval
 * gate and the Computer tab need no second code path. Registered by its own plugin (plugins/opencode); the runner only knows this interface.
 */
export interface CodeEngine {
  id: CodeEngineId
  /** The first message of a new session carries this instead of Claude Code's approval-card hint. */
  hint: string
  /** For an engine that runs a command the owner configured: which one will run, for the Bot-start card (`name` and the command line). undefined = use the engine's label. */
  describe?(ctx: Ctx, model?: string): { name: string; runs: string } | undefined
  /** Turns only run when the owner started them (an agent's own sign-in may be a subscription). Checked again for every later message to the session. */
  attendedOnly?: boolean | ((ctx: Ctx) => boolean | Promise<boolean>)
  /** The engine makes the agent ask before tools run (so Ask first / Review / Act mean something). false = the agent decides (ACP). */
  enforcesAsk: boolean
  /** Throws an HttpError when the engine cannot take a session right now (plugin off, CLI missing). Sync and cheap. */
  admit(ctx: Ctx): void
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

type DefaultReader = (ctx: Ctx) => CodeEngineId | undefined
let defaultReader: DefaultReader = () => undefined
/** The plugin that owns the global default (Settings > Models) says what it is. */
export const setDefaultEngineReader = (f: DefaultReader): void => void (defaultReader = f)

/** The Bot's own choice, else the global default, else Claude Code. Throws when the chosen engine is not available: a session never silently runs on another engine. */
export function pickEngine(ctx: Ctx, agentId: string): CodeEngineId {
  const id = ctx.agents.get(agentId)?.codingEngine ?? defaultReader(ctx) ?? 'claude-code'
  if (id === 'claude-code') return id
  const e = engines.get(id)
  if (!e) throw new HttpError(409, `The ${id} engine is not available. Change this Bot's coding engine (Bot settings), or the default in Settings > Models.`)
  e.admit(ctx)
  return id
}

/** What the owner's New tab needs to know about one engine: is it installed and signed in, and which models it offers. */
export interface EngineStatus { ready: boolean; /** Plain sentence for the owner when not ready. */ hint?: string; models: { id: string; label: string; isDefault?: boolean }[] }
type StatusFn = (ctx: Ctx) => Promise<EngineStatus>
const statuses = new Map<string, StatusFn>()
/** Each engine's own plugin says how to read its readiness (it already has the status code behind Settings > Models). */
export const setEngineStatus = (id: CodeEngineId, f: StatusFn): void => void statuses.set(id, f)
export const engineStatusOf = (id: CodeEngineId): StatusFn | undefined => statuses.get(id)
export const registeredEngine = (id: CodeEngineId): CodeEngine | undefined => engines.get(id)
