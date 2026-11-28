/**
 * Several accounts per coding engine ("a work and a personal Claude login"). A profile is an owner-managed name plus a private config folder under the server's data root; the CLI keeps
 * its own sign-in there and Boathouse never reads it. The built-in Default profile is the CLI's normal location and is never stored.
 * Only the engines whose CLI or SDK can be pointed at a folder have profiles: Claude Code (CLAUDE_CONFIG_DIR), Codex (CODEX_HOME) and Cursor (its sign-in lives under HOME). OpenCode and other agents have none.
 */
export const PROFILE_ENGINES = ['claude-code', 'codex', 'cursor'] as const
export type ProfileEngine = (typeof PROFILE_ENGINES)[number]
export const isProfileEngine = (e: unknown): e is ProfileEngine => (PROFILE_ENGINES as readonly unknown[]).includes(e)
export const DEFAULT_PROFILE_ID = 'default'
export const PROFILE_NAME_MAX = 40
export const PROFILES_PER_ENGINE = 8
/** A stored profile's id: `p` and 12 hex digits. Anything else is never joined into a path. */
export const PROFILE_ID = /^p[0-9a-f]{12}$/
export interface EngineProfile { id: string; engine: ProfileEngine; name: string; /** true for the built-in Default (the CLI's normal location). */ default?: true; createdAt?: number }
/** What a session records about the profile it ran under. `name` is as it was at start (a rename updates it). */
export interface SessionProfile { id: string; name: string }
/** Read through the CLI's own status command (never a credential file). `plan` and `method` are short plain labels. */
export interface ProfileStatus { state: 'signed_in' | 'signed_out' | 'not_installed' | 'error'; plan?: string; method?: string; version?: string; hint?: string }
export interface ProfileLogin { phase: 'idle' | 'waiting' | 'done' | 'failed'; /** The CLI's own sign-in page, only ever a host of that vendor. */ url?: string; /** A one-time code the owner types into the vendor's page (Codex). */ code?: string; /** Claude's CLI is waiting for a code pasted from its sign-in page. */ needsCode?: boolean; error?: string }
/** GET /api/claude-code/profiles */
export type ProfilesRes = Record<ProfileEngine, EngineProfile[]>
