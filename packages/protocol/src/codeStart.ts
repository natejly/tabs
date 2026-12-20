import type { CodeCcOptions } from './codeClaude.js'
import type { CodeEngineId, Effort } from './index.js'
import type { CodeMode } from './codeMode.js'

/** One coding engine as the New tab's "Coding session" composer sees it (GET /api/claude-code/engines). `ready` = installed, turned on and signed in; `decides` = the agent, not Boathouse, picks what it asks, so there is no mode. */
export interface CodeEngineView { id: CodeEngineId; label: string; ready: boolean; /** Plain sentence for the owner when not ready. */ hint?: string; preview?: boolean; decides: boolean; /** Where a start with no explicit workspace runs: 'current' only when the agent makes its own worktree (Claude Code). */ defaultWorkspace: 'new' | 'current'; models: { id: string; label: string; isDefault?: boolean }[]; /** Thinking efforts the engine takes (Claude Code only: low to max); absent = none to pick. */ efforts?: (Effort | 'xhigh' | 'max')[] }
/** POST /api/claude-code/sessions (owner only): the owner starts a coding session; their Enter is the approval, so no start card. */
export interface CodeStartReq { /** An approved folder's id, or leave out and send `path`. */ repoId?: string; /** Any folder on the chosen computer: choosing it is the owner's approval, so it is recorded as an approved folder on the way (git or not). */ path?: string; /** The computer to run on (CodeMachine.id); missing = the last one used, else the server's own. */ machineId?: string; /** The Scratch project: a fresh folder with no repo (repoId is `scratch`). */ scratch?: boolean; engine: CodeEngineId; model?: string; /** Claude Code only; ignored elsewhere. */ effort?: Effort | 'xhigh' | 'max'; /** Claude Code's own options for the session (codeClaude.ts): flags like its permission mode, thinking, fallback model, tools, system prompt, agent. */ cc?: CodeCcOptions; /** Omitted: a trusted repo starts at Act on its own, else the session follows its Bot. 'skip' is the owner's Skip permissions (the gate's floors still ask). */ mode?: CodeMode; workspace?: 'new' | 'current'; /** Start in one of the repo's existing worktrees (its absolute path, from GET /repos/:id/worktrees) instead of a fresh one; wins over `workspace`. */ worktreePath?: string; /** Omitted: the session opens idle in the folder and nothing is sent until the owner types. */ prompt?: string; confirm?: boolean; /** "With: <Bot>": a Bot that joins the session at start (the owner's own action, no card). */ botId?: string; /** Files from the start page's +: uploaded under `stage` (POST /api/claude-code/start-attachments) before the session exists, then named here so they ride the first message. */ stage?: string; attachments?: string[]; /** The branch or ref this session's new worktree starts from; omitted = the project's base branch. */ base?: string; /** A client-made id (letters, digits, dash): GET /api/claude-code/setup/<id> reports the worktree setup stages and POST .../cancel stops it. */ setupId?: string }
export interface CodeStartRes { id: string; agentId: string; title: string }
/** The plain sentence for an engine whose agent, not Boathouse, picks what it asks (`enforcesAsk` false): on the start card and in the New tab. */
export const decidesSentence = (who: string): string => `${who} decides what it asks before running commands or editing; Tabs can't stop them beforehand.`

/** The one line the start page and settings show for a folder that is not a git work tree. */
export const PLAIN_NOTE = 'Not a git folder: works in place, no branches or pull requests'
export const isPlainFolder = (r: { vcs?: 'git' | 'none' } | undefined): boolean => r?.vcs === 'none'
/** Workspace choices a folder offers: a plain folder has only the current one (no worktree to make). */
export const workspacesFor = (r: { vcs?: 'git' | 'none' } | undefined): ('new' | 'current')[] => (isPlainFolder(r) ? ['current'] : ['current', 'new'])
/** The workspace a start really uses: plain folders are always in place. */
export const effectiveWorkspace = (r: { vcs?: 'git' | 'none' } | undefined, want: 'new' | 'current'): 'new' | 'current' => (isPlainFolder(r) ? 'current' : want)

/** One stage of a new worktree's setup (wtsetup.ts), as the New tab shows it. */
export interface CodeSetupStage { id: 'check' | 'fetch' | 'checkout' | 'submodules' | 'sparse' | 'start'; label: string; state: 'pending' | 'running' | 'done' | 'skipped' }
/** GET /api/claude-code/setup/:id */
export interface CodeSetupView { stages: CodeSetupStage[]; /** 0-100 over the stages that run. */ percent: number; /** What is running right now (the git step in plain words). */ tail?: string; cancelled?: boolean; finished?: boolean }
