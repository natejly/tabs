import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { CODE_ENGINES, SETTINGS_PATHS, projectEngineOn, resolveRow, PROJECT_SCALARS, type CodeEngineId, type CodeProjectDefaults, type CodeRepo, type ProjectRow, type ProjectScalar, type ProjectValue } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { getConfig as pullsConfig } from '../pulls/ghrun.js'
import { parseRemote } from './forge/detect.js'
import { git } from './git.js'
import { readRootProjectFile } from './rootfile.js'
import { config, repoOf, type Rec } from './store.js'

const NAME = /^[\w.-]{1,64}$/
const Mcp = z.object({ enabled: z.boolean().optional() }).strict()
/** What the owner may store as a project's overrides (owner-only route and config save). Anything else is refused. */
export const ProjectDefaultsSchema = z.object({
  model: z.string().trim().max(100).optional(),
  fallbackModel: z.string().trim().max(200).optional(),
  workspace: z.enum(['new', 'current']).optional(),
  autoPull: z.boolean().optional(),
  mergeMethod: z.enum(['merge', 'squash', 'rebase']).optional(),
  commitStyle: z.enum(['repo', 'conventional']).optional(),
  commitNotes: z.string().max(500).optional(),
  submodules: z.enum(['recursive', 'top', 'skip']).optional(),
  responseStreaming: z.enum(['full', 'paragraph']).optional(),
  engines: z.record(z.enum(CODE_ENGINES), z.boolean()).optional(),
  mcp: z.record(z.string().regex(NAME), Mcp).optional(),
  disabledSkills: z.array(z.string().regex(NAME)).max(100).optional(),
}).strict()

/** Drop empty fields so "inherit" is the absence of a key. */
export function tidy(d: CodeProjectDefaults): CodeProjectDefaults | undefined {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) continue
    out[k] = v
  }
  return Object.keys(out).length ? (out as CodeProjectDefaults) : undefined
}

export const defaultsOf = (ctx: Ctx, repoId: string | undefined): CodeProjectDefaults | undefined => (repoId ? repoOf(ctx, repoId)?.defaults : undefined)

/** The all-projects layer: the Coding settings and the app's fallback model. `ws` is the engine-derived workspace default (runner.defaultWorkspace). */
export function envValues(ctx: Ctx, ws: 'new' | 'current'): Partial<Record<ProjectScalar, ProjectValue>> {
  const c = config(ctx)
  return { model: c.model, fallbackModel: ctx.settings.get().codeFallbackModel, workspace: ws, autoPull: c.autoPull === true ? true : undefined, mergeMethod: pullsConfig(ctx).mergeMethod, commitStyle: c.commitStyle, commitNotes: c.commitNotes, submodules: c.worktreeSubmodules, responseStreaming: ctx.settings.get().responseStreaming }
}

/** Every scalar setting with its source and chain, for one project or (undefined) for all projects. */
export function rowsFor(ctx: Ctx, repo: CodeRepo | undefined, ws: 'new' | 'current'): ProjectRow[] {
  const env = envValues(ctx, ws)
  return PROJECT_SCALARS.map((k) => resolveRow(k, repo ? (repo.defaults ?? {}) : undefined, env))
}

/** One value as new sessions of this project get it; env and built-in layers fill in. */
export function effective(ctx: Ctx, repoId: string | undefined, key: ProjectScalar, ws: 'new' | 'current' = 'new'): ProjectValue {
  const env = envValues(ctx, ws)
  if (key === 'submodules' && !env.submodules) { const r = repoId ? repoOf(ctx, repoId) : undefined; if (r && !r.machineId) env.submodules = readRootProjectFile(r.path).submodules } // under the owner's settings, over the built-in
  return resolveRow(key, defaultsOf(ctx, repoId) ?? {}, env).value
}

/** A new session on an engine this project switched off is refused (running ones finish). */
export function engineProblem(repo: CodeRepo | undefined, engine: CodeEngineId, label: string): string | undefined {
  return repo && !projectEngineOn(repo.defaults, engine) ? `${label} is switched off for ${repo.label}. Turn it on in ${SETTINGS_PATHS.claudeCode} > New sessions, or pick another engine.` : undefined
}

/** Servers without the ones a project switched off. Applies to the owner's own servers and the shared ones from Settings > Connections alike. */
export function dropOff<T extends Record<string, unknown>>(o: NonNullable<CodeProjectDefaults['mcp']>, servers: T): T {
  return Object.fromEntries(Object.entries(servers).filter(([n]) => o[n]?.enabled !== false)) as T
}
export function applyProjectMcp<T extends Record<string, unknown>>(ctx: Ctx, s: Pick<Rec, 'repoId'>, servers: T | undefined): T | undefined {
  const o = defaultsOf(ctx, s.repoId)?.mcp
  return o && servers ? dropOff(o, servers) : servers
}

/** Deny rules that hide this project's disabled skills from its sessions. */
export const skillDenyRules = (ctx: Ctx, s: Pick<Rec, 'repoId'> | undefined): string[] => (s ? (defaultsOf(ctx, s.repoId)?.disabledSkills ?? []).map((n) => `Skill(${n})`) : [])

/** The merge method a project's override sets for the repository `owner/name`, found by each overriding project's own `origin`. */
export async function projectMergeMethod(ctx: Ctx, slug: string): Promise<'merge' | 'squash' | 'rebase' | undefined> {
  const l = slug.toLowerCase()
  for (const r of config(ctx).repos) {
    const m = r.defaults?.mergeMethod
    if (!m || r.machineId) continue
    const raw = await git(r.path, ['remote', 'get-url', 'origin']).catch(() => '')
    if (parseRemote(raw.trim())?.path.replace(/^\/+/, '').toLowerCase() === l) return m
  }
  return undefined
}
/** Same, for the Pull requests page: every overriding project's repository slug and method. */
export async function projectMergeMethods(ctx: Ctx): Promise<Record<string, 'merge' | 'squash' | 'rebase'>> {
  const out: Record<string, 'merge' | 'squash' | 'rebase'> = {}
  for (const r of config(ctx).repos) {
    const m = r.defaults?.mergeMethod
    if (!m || r.machineId) continue
    const p = parseRemote((await git(r.path, ['remote', 'get-url', 'origin']).catch(() => '')).trim())?.path.replace(/^\/+/, '')
    if (p) out[p] = m
  }
  return out
}

const dirs = (d: string): string[] => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).filter((n) => NAME.test(n)) } catch { return [] } }
/** Skill names a project's sessions can see: the user's and the project's own `.claude/skills` folders. Names only. */
export const listSkills = (repo: CodeRepo): string[] => (repo.machineId ? [] : [...new Set([...dirs(path.join(os.homedir(), '.claude', 'skills')), ...dirs(path.join(repo.path, '.claude', 'skills'))])].sort())

/** The commit and PR wording for a repo's sessions: its project override, else all projects. */
export const styleOf = (ctx: Ctx, repoId: string | undefined): { commitStyle: 'repo' | 'conventional'; commitNotes: string } => ({ commitStyle: effective(ctx, repoId, 'commitStyle') as 'repo' | 'conventional', commitNotes: String(effective(ctx, repoId, 'commitNotes')) })
