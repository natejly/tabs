import type { CodeEngineId } from './index.js'

/** Per-project defaults for coding sessions (T3 threads-projects-53/54, providers-09, automation-56). A field left out inherits: project override -> all projects (the environment) -> built-in default. */
export type ProjectMergeMethod = 'merge' | 'squash' | 'rebase'
/** A server switched off for this project (`enabled: false`). Adding a server for one project is Settings > Tools (its Projects list). */
export interface CodeProjectMcp { enabled?: boolean }
export interface CodeProjectDefaults {
  /** Model for new Claude Code sessions that name none. */
  model?: string
  /** Model a new session starts on while its plan is out of usage. */
  fallbackModel?: string
  /** 'new' = a fresh worktree, 'current' = the repo folder. */
  workspace?: 'new' | 'current'
  autoPull?: boolean
  mergeMethod?: ProjectMergeMethod
  commitStyle?: 'repo' | 'conventional'
  commitNotes?: string
  /** Submodules of a new task worktree: 'recursive', 'top' level only, or 'skip'. */
  submodules?: 'recursive' | 'top' | 'skip'
  /** T3's per-project text generation override: how this project's coding replies stream. 'full' waits for the whole reply; 'paragraph' shows each finished paragraph or code block. Unset = the Chat setting (live text when that is Wait for full reply, as before). */
  responseStreaming?: 'full' | 'paragraph'
  /** An engine switched off (false) or explicitly on (true) for this project. Running sessions finish; no new one starts on an engine that is off. */
  engines?: Partial<Record<CodeEngineId, boolean>>
  mcp?: Record<string, CodeProjectMcp>
  /** Skill names hidden from this project's sessions. */
  disabledSkills?: string[]
}

export const PROJECT_SCALARS = ['model', 'fallbackModel', 'workspace', 'autoPull', 'mergeMethod', 'commitStyle', 'commitNotes', 'submodules', 'responseStreaming'] as const
export type ProjectScalar = (typeof PROJECT_SCALARS)[number]
export type ProjectValue = string | boolean
export type ProjectLayerName = 'project' | 'environment' | 'default'
export const PROJECT_LAYER_LABELS: Record<ProjectLayerName, string> = { project: 'This project', environment: 'All projects', default: 'Built-in default' }
export const PROJECT_BUILTIN: Record<ProjectScalar, ProjectValue> = { model: '', fallbackModel: '', workspace: 'new', autoPull: false, mergeMethod: 'squash', commitStyle: 'repo', commitNotes: '', submodules: 'recursive', responseStreaming: 'paragraph' }
export const PROJECT_LABELS: Record<ProjectScalar, string> = { model: 'Default model', fallbackModel: 'Fallback model', workspace: 'Workspace for new sessions', autoPull: 'Keep checkouts up to date', mergeMethod: 'Pull request merge method', commitStyle: 'Commit and PR wording', commitNotes: 'Extra writing instructions', submodules: 'Submodules in new worktrees', responseStreaming: 'Response streaming' }

export interface ProjectChainLink { layer: ProjectLayerName; /** Absent = this layer does not set it. */ value?: ProjectValue }
export interface ProjectRow { key: ProjectScalar; value: ProjectValue; /** The layer the value came from. */ source: ProjectLayerName; chain: ProjectChainLink[] }
/** A layer sets a value when it is not undefined; '' (text) counts only at the built-in layer, so a cleared box falls through. */
const set = (v: unknown): v is ProjectValue => v !== undefined && v !== null && v !== ''

/** One setting's resolved value and the chain behind it: project override, then the environment's value, then the built-in default. `project` undefined = the all-projects view (no project layer). */
export function resolveRow(key: ProjectScalar, project: CodeProjectDefaults | undefined, env: Partial<Record<ProjectScalar, ProjectValue>>): ProjectRow {
  const chain: ProjectChainLink[] = [
    ...(project ? [{ layer: 'project' as const, ...(set(project[key]) ? { value: project[key] as ProjectValue } : {}) }] : []),
    { layer: 'environment', ...(set(env[key]) ? { value: env[key] as ProjectValue } : {}) },
    { layer: 'default', value: PROJECT_BUILTIN[key] },
  ]
  const hit = chain.find((l) => l.value !== undefined)!
  return { key, value: hit.value!, source: hit.layer, chain }
}

/** Is an engine allowed to start new sessions in this project? Anything not switched off is on. */
export const projectEngineOn = (p: CodeProjectDefaults | undefined, engine: CodeEngineId): boolean => p?.engines?.[engine] !== false

/** How many overrides a project sets (the "Reset all" button and the count next to a project). */
export function overrideCount(p: CodeProjectDefaults | undefined): number {
  if (!p) return 0
  return PROJECT_SCALARS.filter((k) => set(p[k])).length + Object.keys(p.engines ?? {}).length + Object.keys(p.mcp ?? {}).length + (p.disabledSkills?.length ?? 0)
}
