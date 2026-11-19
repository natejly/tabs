import type { CodeEngineId, Effort } from './index.js'
import type { CodeMode } from './codeMode.js'

/** One coding engine as the New tab's "Coding session" composer sees it (GET /api/claude-code/engines). `ready` = installed, turned on and signed in; `decides` = the agent, not Boathouse, picks what it asks, so there is no mode. */
export interface CodeEngineView { id: CodeEngineId; label: string; ready: boolean; /** Plain sentence for the owner when not ready. */ hint?: string; preview?: boolean; decides: boolean; models: { id: string; label: string; isDefault?: boolean }[]; /** Thinking efforts the engine takes (Claude Code only); absent = none to pick. */ efforts?: Effort[] }
/** POST /api/claude-code/sessions (owner only): the owner starts a coding session; their Enter is the approval, so no start card. */
export interface CodeStartReq { repoId: string; /** The Scratch project: a fresh folder with no repo (repoId is `scratch`). */ scratch?: boolean; engine: CodeEngineId; model?: string; /** Claude Code only; ignored elsewhere. */ effort?: Effort; /** Omitted: a trusted repo starts at Act on its own, else the session follows its Bot. 'skip' is the owner's Skip permissions (the gate's floors still ask). */ mode?: CodeMode; workspace?: 'new' | 'current'; prompt: string; confirm?: boolean; /** "With: <Bot>": a Bot that joins the session at start (the owner's own action, no card). */ botId?: string }
export interface CodeStartRes { id: string; agentId: string; title: string }
/** The plain sentence for an engine whose agent, not Boathouse, picks what it asks (`enforcesAsk` false): on the start card and in the New tab. */
export const decidesSentence = (who: string): string => `${who} decides what it asks before running commands or editing; Boathouse can't stop them beforehand.`
