import type { CatalogModel, CodeCaps } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { claudeLabel } from '../../providers/models.js'
import { claudeCatalog, claudeFamily, resolveClaudeAlias } from '../../providers/modelcatalog.js'
import type { Rec } from './store.js'

export const CLAUDE_ID = /^claude-[\w.-]{2,60}(\[1m\])?$/
const short = (id: string): string => (claudeLabel(id) ?? id).replace(/^Claude\s+/i, '')
const FAMILY_WORD = /^(?!default(\[|$))[a-z]+(\[1m\])?$/
/**
 * The model handed to Claude Code. A family word ("opus") becomes the full id of that family's newest model in the app's list, because the CLI's own alias can trail a release
 * (2.1.352 ran `opus` as Opus 5.5 with Opus 5.6 out); a full id and `default` go as given. The session record keeps what was picked.
 */
export const ccModel = (m: string | undefined): string | undefined => (m && FAMILY_WORD.test(m) ? resolveClaudeAlias(m) ?? m : m)
/**
 * A Claude Code model menu as the owner should read it: a family word is named for what it runs now ("Newest Opus", now Opus 5.6), and every model of the app's list
 * that the menu lacks is added by its exact id, so a version can be pinned.
 */
export function claudeChoices<T extends { id: string; label: string }>(rows: readonly T[]): (T | { id: string; label: string; description?: string })[] {
  const named = rows.map((r) => {
    const to = FAMILY_WORD.test(r.id) ? resolveClaudeAlias(r.id) : undefined
    const fam = to ? claudeFamily(to) : undefined
    return to && fam ? { ...r, label: `Newest ${fam[0]!.toUpperCase()}${fam.slice(1)}`, description: `Now ${short(to)}` } : r
  })
  const have = new Set(rows.map((r) => r.id.replace(/\[1m\]$/, '')))
  return [...named, ...claudeCatalog().filter((m) => !have.has(m.id)).map((m) => ({ id: m.id, label: short(m.id) }))]
}
/**
 * What Claude Code lists (the Agent SDK's supported models) as full model ids for the app's model list: a row's own id when it is one,
 * else the id its alias resolves to (`resolvedModel`). A row that names no full id (an alias from an older CLI) adds nothing.
 */
export function cliCatalog(models: NonNullable<CodeCaps['models']>): CatalogModel[] {
  const out = new Map<string, CatalogModel>()
  for (const m of models) {
    const id = [m.id, m.resolved].find((x) => !!x && CLAUDE_ID.test(x))?.replace(/\[1m\]$/, '')
    if (id && !out.has(id)) out.set(id, { id })
  }
  return [...out.values()]
}
/** Words Claude Code takes as a model whether or not the last probe listed it: an alias or a full claude-* id. */
export const isClaudeModel = (id: string): boolean => /^(opus|sonnet|haiku|fable)(\[1m\])?$/.test(id) || CLAUDE_ID.test(id)

/**
 * The Bot's coding model for a Claude Code session that was started with no model: only when it is a Claude alias or claude-* id, and only when the Bot's coding engine is Claude Code (or unset).
 * A Bot set to another engine keeps that engine's ids (a Cursor `claude-opus-5-5-medium` is not one Claude Code takes).
 */
export function claudeCodingModel(ctx: Ctx, s: Pick<Rec, 'agentId'>): string | undefined {
  const bot = ctx.agents.get(s.agentId)
  const m = bot?.codingModel?.trim()
  if (!m || (bot?.codingEngine && bot.codingEngine !== 'claude-code')) return undefined
  return isClaudeModel(m) ? m : undefined
}
