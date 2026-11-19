/** Native coding-CLI sessions the owner already has on disk, found by the claude-code plugin (plugins/claude-code/nativesessions.ts). Listing and previews are read-only; Adopt makes a Boathouse session that resumes one. */
export const NATIVE_ENGINES = ['claude-code', 'codex'] as const
export type NativeEngine = (typeof NATIVE_ENGINES)[number]

/** One transcript file, summarised. Every string is already cleaned (ANSI and control characters gone, bidi/zero-width shown as marks) and capped. */
export interface NativeSession {
  engine: NativeEngine
  /** The CLI's own id: what resume takes (Claude Code session id, Codex thread id). */
  id: string
  title: string
  cwd: string
  branch?: string
  startedAt?: number
  updatedAt: number
  /** User prompts plus assistant replies (tool traffic excluded). `approx`: the file was bigger than the scan limit, so this counts the part read. */
  messages: number
  approx?: true
  bytes: number
  /** Written to within the last two minutes: it may still be running in a terminal. */
  recent?: true
  /** The Boathouse session that already resumes it. */
  adopted?: string
}
export interface NativeMessage { role: 'user' | 'assistant'; text: string; at?: number }
export interface NativeTranscript { session: NativeSession; messages: NativeMessage[]; /** Earlier messages left out of `messages`. */ hidden: number; truncated?: true }
export interface NativeListing { repo: { id: string; label: string; path: string }; sessions: NativeSession[]; /** Which engines can resume (the Codex engine may be off). */ engines: Record<NativeEngine, boolean> }
export interface AdoptReq { engine: NativeEngine; id: string; repo: string; botId: string }

/** One search hit over the owner's Boathouse coding sessions. `snippet` marks the matched words with \u0001 ... \u0002 (never HTML). */
export interface CodeSearchHit { sessionId: string; title: string; repoId: string; branch?: string; engine?: string; phase?: string; at: number; snippet: string; pinned?: true; settled?: true }
