import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeCaps } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { claudeCodingModel } from './claudemodel.js'
import { ownerEnv } from './ownerstart.js'
import { claudeConfigRoot } from './profiles.js'
import { effective } from './projectdefaults.js'
import { config, originOf, useGlobalSetup, type Rec } from './store.js'

const named = (m: unknown): string | undefined => (typeof m === 'string' && m.trim() && m.trim() !== 'default' ? m.trim().slice(0, 100) : undefined)
const modelIn = (file: string): string | undefined => { try { return named((JSON.parse(fs.readFileSync(file, 'utf8')) as { model?: unknown }).model) } catch { return undefined } }

/** The model the owner's own Claude Code setup names, in the CLI's order: the environment, the folder's local and project settings, the user's. (Claude Code's list always gives its built-in default for `default`, also when a settings file says otherwise.) */
function claudeSetupModel(ctx: Ctx, cwd: string | undefined, user: boolean): string | undefined {
  if (ownerEnv.fake) return undefined // tests must not read the real ~/.claude
  return named(process.env.ANTHROPIC_MODEL)
    ?? (cwd ? modelIn(path.join(cwd, '.claude', 'settings.local.json')) ?? modelIn(path.join(cwd, '.claude', 'settings.json')) : undefined)
    ?? (user ? modelIn(path.join(claudeConfigRoot(ctx, {}, os.homedir()), 'settings.json')) : undefined)
}

/** What a Claude Code session runs when nobody picks a model, in the runner's order: the project's default (else all projects'), the Bot's coding model, the Coding settings, then Claude Code's own setup. Undefined: Claude Code's built-in default. */
export function defaultModel(ctx: Ctx, o: { agentId?: string; /** A start in this project; a session that already runs has no project step left. */ repoId?: string; cwd?: string; /** false: the session does not load the user's own ~/.claude (a Bot's, or one that read untrusted content). */ user?: boolean }): string | undefined {
  return (o.repoId ? named(effective(ctx, o.repoId, 'model')) : undefined)
    ?? (o.agentId ? claudeCodingModel(ctx, { agentId: o.agentId }) : undefined)
    ?? named(config(ctx).model)
    ?? claudeSetupModel(ctx, o.cwd, o.user !== false)
}

/** A session's model list with what Default means for it. Claude Code gives its built-in default there; on another computer nobody here knows that computer's setup, so the row names none. */
export function defaultRow(ctx: Ctx, s: Pick<Rec, 'agentId' | 'cwd' | 'remote' | 'origin' | 'tainted'>, models: CodeCaps['models']): CodeCaps['models'] {
  const runs = s.remote ? undefined : defaultModel(ctx, { agentId: s.agentId, cwd: s.cwd, user: useGlobalSetup(ctx) || (originOf(s as Rec) === 'user' && !s.tainted) })
  return models?.map((m) => { if (m.id !== 'default' || (!runs && !s.remote)) return m; const { resolved: _r, ...rest } = m; return runs ? { ...rest, resolved: runs } : rest })
}
