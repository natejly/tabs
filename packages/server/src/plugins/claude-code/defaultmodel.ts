import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeCaps } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { claudeCodingModel, ownerEnv } from './claudemodel.js'
import { launchModel, shownVar } from './enginelaunch.js'
import { claudeConfigRoot } from './profiles.js'
import { effective } from './projectdefaults.js'
import { config, originOf, useGlobalSetup, type Rec } from './store.js'

const named = (m: unknown): string | undefined => (typeof m === 'string' && m.trim() && m.trim() !== 'default' ? m.trim().slice(0, 100) : undefined)
const setIn = (file: string): { env?: string; model?: string } => {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { model?: unknown; env?: { ANTHROPIC_MODEL?: unknown } }; return { env: named(j.env?.ANTHROPIC_MODEL), model: named(j.model) } } catch { return {} }
}
/** The main checkout a folder belongs to (a worktree's too), or undefined outside a repository. Files only: this is read at every ask. */
function mainCheckout(cwd: string): string | undefined {
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    const g = path.join(d, '.git')
    try {
      if (fs.statSync(g).isDirectory()) return d
      const wt = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(fs.readFileSync(g, 'utf8'))?.[1]
      return wt ? path.resolve(d, wt) : d
    } catch { /* no .git here: look above */ }
    if (path.dirname(d) === d) return undefined
  }
}

type From = {
  cwd?: string; /** The account the session runs under. */ profile?: Rec['profile']; /** Its own start options. */ cc?: Rec['cc']; /** The model of the agent it was started as. */ agentModel?: string
  /** Which of Claude Code's settings files it loads (default: all). A Bot's session, or one that read untrusted content, does not load the user's. */ sources?: readonly string[]
  /** The launch variables as a start read them, when one did. */ launch?: Record<string, string | undefined>
}
/** The model the owner's own Claude Code setup names, as the CLI reads it (checked with 2.1.358): --model in the launch arguments, the model of the agent it starts as, ANTHROPIC_MODEL in a settings file, then in the environment, then a settings file's `model`. Of the files: the session's own, the main checkout's local one, the folder's local one, its project's, the user's. (Claude Code's list always gives its built-in default for `default`, also when these say otherwise.) null: a launch variable names one that only a start reads. */
function claudeSetupModel(ctx: Ctx, o: From): string | null | undefined {
  if (ownerEnv.fake) return undefined // tests must not read the real ~/.claude
  const asked = named(launchModel(ctx, { profile: o.profile })) ?? (o.agentModel === 'inherit' ? undefined : named(o.agentModel))
  if (asked) return asked
  const main = o.cwd ? mainCheckout(o.cwd) : undefined, on = (s: string): boolean => o.sources?.includes(s) ?? true
  const files = [
    ...(o.cc?.settings ? [o.cc.settings] : []),
    ...(on('local') ? [...new Set([main, o.cwd])].flatMap((d) => (d ? [path.join(d, '.claude', 'settings.local.json')] : [])) : []),
    ...(on('project') && o.cwd ? [path.join(o.cwd, '.claude', 'settings.json')] : []),
    ...(on('user') ? [path.join(claudeConfigRoot(ctx, { profile: o.profile }, os.homedir()), 'settings.json')] : []),
  ].map(setIn)
  const inFile = files.find((f) => f.env)?.env
  if (inFile) return inFile
  const v = o.launch ? o.launch.ANTHROPIC_MODEL : shownVar(ctx, { profile: o.profile }, 'ANTHROPIC_MODEL')
  return v === null ? null : named(v ?? o.cc?.env?.ANTHROPIC_MODEL ?? process.env.ANTHROPIC_MODEL) ?? files.find((f) => f.model)?.model // a blank variable hides the ones behind it
}

/** What a Claude Code session runs when nobody picks a model, in the runner's order: the project's default (else all projects'), the Bot's coding model, the Coding settings, then Claude Code's own setup. Undefined: Claude Code's built-in default. null: it is set, and only a start can read it. */
export function defaultModel(ctx: Ctx, o: From & { agentId?: string; /** A start in this project; a session that already runs has no project step left. */ repoId?: string; /** It runs on another computer: the model that computer's own Claude Code setup gave it, when it has said one. */ away?: { model?: string } }): string | null | undefined {
  return (o.repoId ? named(effective(ctx, o.repoId, 'model')) : undefined)
    ?? (o.agentId ? claudeCodingModel(ctx, { agentId: o.agentId }) : undefined)
    ?? named(config(ctx).model)
    ?? (o.away ? o.away.model : claudeSetupModel(ctx, o))
}

type Session = Pick<Rec, 'agentId' | 'cwd' | 'launchCwd' | 'remote' | 'origin' | 'tainted' | 'profile' | 'cc' | 'caps' | 'awayModel'>
/** The model Default is in a session: what its row names and what a pick of it runs. */
export function sessionDefault(ctx: Ctx, s: Session, launch?: From['launch']): string | null | undefined {
  const own = originOf(s as Rec) === 'user' ? !s.tainted : useGlobalSetup(ctx) // as the runner's plainClaude and isolation: does it load the user's own settings
  const sources = s.cc?.restricted ? [] : s.cc?.settingSources ?? (own ? undefined : ['project', 'local'])
  return defaultModel(ctx, { agentId: s.agentId, cwd: s.launchCwd ?? s.cwd, profile: s.profile, cc: s.cc, agentModel: s.cc?.agent ? s.caps?.agents?.find((a) => a.name === s.cc!.agent)?.model : undefined, sources, launch, ...(s.remote ? { away: { model: s.awayModel } } : {}) }) // Claude Code reads the folder it was launched in, also after the session moved to a worktree
}

/** The exact model a listed short name stands for, so its name keeps the version when its own row is hidden. */
export function exactIn(models: readonly { id: string; resolved?: string }[], id: string): string {
  const long = /\[1m\]$/i.test(id)
  return models.find((m) => m.id === id)?.resolved ?? (long ? models.find((m) => m.id === id.slice(0, -4) && m.resolved && !/\[1m\]$/i.test(m.resolved)) : undefined)?.resolved?.concat('[1m]') ?? id
}
/** The list with what Default means in it. Claude Code gives its built-in default there; `null`: nobody here can say, so the row names none. */
export const withDefault = <T extends { id: string; resolved?: string }>(models: readonly T[], runs: string | null | undefined): T[] =>
  models.map((m) => { if (m.id !== 'default' || runs === undefined) return m; const { resolved: _r, ...rest } = m; return (runs === null ? rest : { ...rest, resolved: exactIn(models, runs) }) as T })
/** A session's model list. On another computer that has not said, Default names none. */
export function defaultRow(ctx: Ctx, s: Session, models: CodeCaps['models']): CodeCaps['models'] {
  const runs = sessionDefault(ctx, s)
  return models && withDefault(models, runs === undefined && s.remote ? null : runs)
}
