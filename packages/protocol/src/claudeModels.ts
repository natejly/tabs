/**
 * The one Claude model registry every picker, validator and default reads. The live list comes from discovery (the Claude CLI's own
 * supportedModels, the models endpoint when a key exists); CLAUDE_SEED is only what is left when discovery fails. Any well-formed
 * claude-* id is accepted, listed or not: the CLI itself is the judge of whether it runs.
 */

/** Fallback only. Newest first within a family. */
export const CLAUDE_SEED = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const
/** Main chat model for a fresh install and the stand-in for an unreadable id. */
export const CLAUDE_DEFAULT_ID = 'claude-opus-5-5'
/** Background tier (reviewer, summaries). */
export const CLAUDE_CHEAP_ID = 'claude-sonnet-5-5'
/** Claude Code's moving aliases; each resolves to that family's newest model. */
export const CLAUDE_ALIASES = ['opus', 'fable', 'sonnet', 'haiku'] as const
/** Picker order of families (the CLI's own order). Unknown families sort after these. */
const FAMILY_ORDER = ['opus', 'fable', 'mythos', 'sonnet', 'haiku']

/** A full Claude id as the CLI takes it, optionally with the 1M-context suffix. */
export const CLAUDE_ID_RE = /^claude-[a-z0-9][\w.-]{1,60}(\[1m\])?$/
export const isClaudeId = (id: string): boolean => CLAUDE_ID_RE.test(id)
export const isClaudeAlias = (id: string): boolean => /^(opus|sonnet|haiku|fable)(\[1m\])?$/.test(id)

export interface ClaudeParts { family: string; major?: number; minor?: number }
/** "claude-opus-5-6" -> opus 5.6; "claude-haiku-4-5-20251001" -> haiku 4.5; the older "claude-3-5-sonnet" too. */
export function claudeParts(id: string): ClaudeParts | undefined {
  const bare = id.replace(/\[1m\]$/i, '')
  const a = /^claude-([a-z]+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?(?=-|$)/i.exec(bare)
  if (a && !/^\d/.test(a[1]!)) return { family: a[1]!.toLowerCase(), ...(a[2] ? { major: +a[2] } : {}), ...(a[3] ? { minor: +a[3] } : {}) }
  const b = /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)/i.exec(bare)
  return b ? { family: b[3]!.toLowerCase(), major: +b[1]!, ...(b[2] ? { minor: +b[2] } : {}) } : undefined
}
export const claudeFamily = (id: string): string | undefined => claudeParts(id)?.family
/** Accepted without being listed: a full id with a family and a version (claude-opus-5-9), so a newer model works but a bare word (claude-nonesuch) does not. */
export const isVersionedClaudeId = (id: string): boolean => isClaudeId(id) && claudeParts(id)?.major !== undefined

/** "Claude Opus 5.6"; an id that does not parse is shown as itself. */
export function claudeLabel(id: string): string {
  const p = claudeParts(id)
  if (!p) return id
  const v = p.major !== undefined ? ` ${p.major}${p.minor !== undefined ? `.${p.minor}` : ''}` : ''
  return `Claude ${p.family[0]!.toUpperCase()}${p.family.slice(1)}${v}${/\[1m\]$/i.test(id) ? ' (1M)' : ''}`
}

/**
 * The CLI lists its aliases by display name only ("opus" = "Opus 5.6"). That name is the alias's full id in words, so turn it back:
 * "Opus 5.6" -> claude-opus-5-6. Undefined when the name carries no version.
 */
export function idFromDisplay(alias: string, displayName: string): string | undefined {
  const fam = alias.replace(/\[1m\]$/i, '').toLowerCase()
  const v = new RegExp(`\\b${fam}\\s+(\\d{1,2})(?:\\.(\\d{1,2}))?\\b`, 'i').exec(displayName)
  return v ? `claude-${fam}-${v[1]}${v[2] ? `-${v[2]}` : ''}` : undefined
}

/** Picker order: family (opus, fable, sonnet, haiku, then others by name), newest version first, a dated snapshot after its plain id. */
export function compareClaude(a: string, b: string): number {
  const pa = claudeParts(a), pb = claudeParts(b)
  const rank = (p?: ClaudeParts) => { const i = p ? FAMILY_ORDER.indexOf(p.family) : -1; return i < 0 ? FAMILY_ORDER.length : i }
  return rank(pa) - rank(pb) || (pa?.family ?? '').localeCompare(pb?.family ?? '') || (pb?.major ?? -1) - (pa?.major ?? -1) || (pb?.minor ?? -1) - (pa?.minor ?? -1) || a.length - b.length || a.localeCompare(b)
}

/** Discovered ids (aliases already resolved) with the seed: well-formed only, no duplicates, in picker order. An empty discovery is the seed alone. */
export function mergeClaudeIds(discovered: readonly string[], seed: readonly string[] = CLAUDE_SEED): string[] {
  const out = new Set<string>()
  for (const id of [...discovered, ...seed]) { const t = id.trim(); if (isClaudeId(t)) out.add(t) }
  return [...out].sort(compareClaude)
}

/** The newest id of each family among `ids`: the picker's "latest" rows; the rest are "older". */
export function latestPerFamily(ids: readonly string[]): Set<string> {
  const best = new Map<string, string>()
  for (const id of [...ids].sort(compareClaude)) { const f = claudeFamily(id); if (f && !best.has(f)) best.set(f, id) }
  return new Set(best.values())
}

/**
 * A model id typed by the owner, as a stored '<provider>:<id>': a bare claude-* id runs on the Claude plan. Undefined when it is not a
 * well-formed id (spaces, empty, a bare word that names no provider).
 */
export function customModelId(raw: string): string | undefined {
  const t = raw.trim()
  if (!t || /\s/.test(t) || t.length > 200) return undefined
  if (isVersionedClaudeId(t)) return `claude-cli:${t}`
  const i = t.indexOf(':')
  if (i <= 0 || i === t.length - 1 || !/^[a-z][\w-]{0,40}$/.test(t.slice(0, i))) return undefined
  if (t.slice(0, i) === 'claude-cli' && !isVersionedClaudeId(t.slice(i + 1))) return undefined
  return t
}
