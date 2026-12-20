/**
 * Several accounts per coding engine ("a work and a personal Claude login"). A profile is an owner-managed name plus a private config folder under the server's data root; the CLI keeps
 * its own sign-in there and Boathouse never reads it. The built-in Default profile is the CLI's normal location and is never stored.
 * Only the engines whose CLI or SDK can be pointed at a folder have profiles: Claude Code (CLAUDE_CONFIG_DIR), Codex (CODEX_HOME).
 */
export const PROFILE_ENGINES = ['claude-code', 'codex'] as const
export type ProfileEngine = (typeof PROFILE_ENGINES)[number]
export const isProfileEngine = (e: unknown): e is ProfileEngine => (PROFILE_ENGINES as readonly unknown[]).includes(e)
export const DEFAULT_PROFILE_ID = 'default'
export const PROFILE_NAME_MAX = 40
export const PROFILES_PER_ENGINE = 8
/** A stored profile's id: `p` and 12 hex digits. Anything else is never joined into a path. */
export const PROFILE_ID = /^p[0-9a-f]{12}$/
/** Accent colours an account can wear in pickers (a named set, never free text). */
export const PROFILE_COLORS = ['blue', 'green', 'orange', 'red', 'purple', 'pink', 'teal', 'gray'] as const
export type ProfileColor = (typeof PROFILE_COLORS)[number]
export const isProfileColor = (c: unknown): c is ProfileColor => (PROFILE_COLORS as readonly unknown[]).includes(c)
export const PROFILE_BADGE_MAX = 3
/** The initials a badge shows when the owner set none: first letters of up to two words, upper case. */
export const profileInitials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase().slice(0, PROFILE_BADGE_MAX)
export interface EngineProfile { id: string; engine: ProfileEngine; name: string; /** true for the built-in Default (the CLI's normal location). */ default?: true; createdAt?: number; /** Accent colour and initials badge in pickers. */ color?: ProfileColor; badge?: string }
/** What a session records about the profile it ran under. `name` is as it was at start (a rename updates it). */
export interface SessionProfile { id: string; name: string }
/** Read through the CLI's own status command (never a credential file). `plan` and `method` are short plain labels. */
export interface ProfileStatus { state: 'signed_in' | 'signed_out' | 'not_installed' | 'error'; plan?: string; method?: string; version?: string; hint?: string }
export interface ProfileLogin { phase: 'idle' | 'waiting' | 'done' | 'failed'; /** The CLI's own sign-in page, only ever a host of that vendor. */ url?: string; /** A one-time code the owner types into the vendor's page (Codex). */ code?: string; /** Claude's CLI is waiting for a code pasted from its sign-in page. */ needsCode?: boolean; error?: string }
/** GET /api/claude-code/profiles */
export type ProfilesRes = Record<ProfileEngine, EngineProfile[]>

/** Engines whose launch (environment, arguments, binary) the owner can edit. Accounts (profiles) exist for the first two only; Cursor and Grok have the per-engine Default. */
export const LAUNCH_ENGINES = ['claude-code', 'codex', 'cursor-cli', 'grok'] as const
export type LaunchEngine = (typeof LAUNCH_ENGINES)[number]
export const isLaunchEngine = (e: unknown): e is LaunchEngine => (LAUNCH_ENGINES as readonly unknown[]).includes(e)
export const LAUNCH_ENV_MAX = 40
export const LAUNCH_ARGS_MAX = 20
export const LAUNCH_ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** A value that names a vault secret instead of holding one: `{{vault:name}}` or `{{vault:name.field}}`. */
export const LAUNCH_SECRET_REF = /^\{\{vault:[a-z0-9_-]{1,40}(?:\.[a-z]{1,20})?\}\}$/
/** One variable as the owner edits it. A sensitive value is stored sealed and never sent back: `set` says there is one, and a save that omits `value` keeps it. */
export interface LaunchEnvVar { key: string; value?: string; sensitive?: boolean; /** Read side only: a sensitive value is stored. */ set?: boolean }
/** GET/PUT /api/claude-code/engine-launch: `profile` is an account id or `default` (the engine's own list, which every account of that engine inherits). */
export interface EngineLaunch { engine: LaunchEngine; profile: string; env: LaunchEnvVar[]; /** One launch argument per entry. */ args: string[]; /** Absolute path of the CLI to run; empty = the usual one. */ binary: string }
