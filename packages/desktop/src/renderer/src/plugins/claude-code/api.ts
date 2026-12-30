import type { CodePlacement, CodeCleanupReport, CodeLayoutView, CodeProjectRepos, CodeScanCandidate, CodeScriptsView, CodeSessionRepo, CodeSessionRepos, CodeSetupView, EngineLaunch, LaunchEngine } from '@tabs/protocol'
import type { CodePermissionId, CodeEngineId, CodeProjectDefaults, ProjectRow, CodeGroup, CodeLinkedPr, CodePeer, CodeCaps, CodeBrowseRes, CodeMachinesRes, CodeNeedsConfirm, CodeRenameRes, CodeCommandsRes, SkillBodyRes, CodeEngineView, CodeStartReq, CodeStartRes, CodeConfig, CodeDiffFile, CodeSearchHit, CodeSession, CodeSummary, EngineProfile, NativeEngine, NativeListing, NativeTranscript, ProfileEngine, ProfileLogin, ProfileStatus, ProfilesRes } from '@tabs/protocol'
import { req } from '../../api'
import { forgetKept } from './tab/viewKeep'
import { forgetSession } from './tab/readCache'

export interface TerminalRow { engine: NativeEngine; id: string; title: string; cwd: string; branch?: string; updatedAt: number; running: boolean; repo?: { id: string; label: string } }

// claude-code plugin routes (owner auth). Kept beside the feature instead of in api.ts.
const B = '/api/claude-code'

/** GET /api/claude-code/project-defaults: one project's (or, with no repo, all projects') settings with where each value comes from. */
export interface ProjectDefaultsView { repo: { id: string; label: string } | null; rows: ProjectRow[]; overrides: CodeProjectDefaults; own?: { model: string; workspace: '' | 'new' | 'current' }; automaticWorkspace?: 'new' | 'current'; engines: { id: CodeEngineId; label: string; on: boolean }[]; mcp: string[]; skills: string[]; projects: { id: string; label: string; overrides: number }[] }
export interface CodeCandidate { path: string; label: string; lastUsedAt: number }

/** Engine accounts (profiles). Listing the names is open; the rest is owner-only. */
export const profilesApi = {
  list: () => req<ProfilesRes>('GET', `${B}/profiles`),
  add: (engine: ProfileEngine, name: string) => req<EngineProfile>('POST', `${B}/profiles`, { engine, name }),
  rename: (id: string, name: string) => req<EngineProfile>('PATCH', `${B}/profiles/${id}`, { name }),
  style: (id: string, o: { color?: string; badge?: string }) => req<EngineProfile>('PATCH', `${B}/profiles/${id}`, o),
  launch: (engine: LaunchEngine, profile: string) => req<EngineLaunch>('GET', `${B}/engine-launch?engine=${engine}&profile=${profile}`),
  saveLaunch: (l: Pick<EngineLaunch, 'engine' | 'profile' | 'env' | 'args' | 'binary'>) => req<EngineLaunch>('PUT', `${B}/engine-launch`, l),
  remove: (id: string) => req<{ removed: EngineProfile }>('DELETE', `${B}/profiles/${id}?confirm=1`),
  status: (engine: ProfileEngine, profile: string) => req<ProfileStatus>('GET', `${B}/profile-status?engine=${engine}&profile=${profile}`),
  login: (engine: ProfileEngine, profile: string) => req<ProfileLogin>('GET', `${B}/profile-login?engine=${engine}&profile=${profile}`),
  startLogin: (engine: ProfileEngine, profile: string) => req<ProfileLogin>('POST', `${B}/profile-login`, { engine, profile }),
  cancelLogin: (engine: ProfileEngine, profile: string) => req<ProfileLogin>('POST', `${B}/profile-login/cancel`, { engine, profile }),
  sendCode: (engine: ProfileEngine, profile: string, code: string) => req<ProfileLogin>('POST', `${B}/profile-login/code`, { engine, profile, code }),
}

/** A background clone (server clonejobs.ts). */
export interface CloneSnapshot { id: string; url: string; destinationPath: string; phase: 'running' | 'done' | 'failed' | 'cancelled'; stage: 'connecting' | 'counting' | 'receiving' | 'resolving' | 'checkout'; percent: number | null; detail: string | null; stalled: boolean; error: string | null; repoId?: string; label: string }

/** `activeId`: the load profile that applies now. `running`: sessions at work on each computer. */
export interface PlacementView { placement: CodePlacement; activeId: string; running: Record<string, number> }
export const codeApi = {
  summary: () => req<CodeSummary>('GET', `${B}/summary`),
  config: () => req<CodeConfig>('GET', `${B}/config`),
  projectDefaults: (repo?: string) => req<ProjectDefaultsView>('GET', `${B}/project-defaults${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`),
  putProjectDefaults: (repo: string, d: CodeProjectDefaults) => req<ProjectDefaultsView>('PUT', `${B}/repos/${encodeURIComponent(repo)}/defaults`, d),
  putEnvDefaults: (d: { model?: string; fallbackModel?: string; workspace?: 'new' | 'current' | '' }) => req<ProjectDefaultsView>('PUT', `${B}/project-defaults/env`, d),
  /** What a project file's worktreeLayout asks and whether its exact commands are approved (owner only). */
  /** Multi-repository projects: what a project covers, tracked folders, and a session's own repositories. */
  repositories: (repo: string) => req<CodeProjectRepos>('GET', `${B}/repos/${encodeURIComponent(repo)}/repositories`),
  scanFolders: (repo: string, path: string) => req<{ candidates: CodeScanCandidate[] }>('POST', `${B}/repos/${encodeURIComponent(repo)}/folders/scan`, { path }),
  trackFolders: (repo: string, paths: string[]) => req<CodeProjectRepos>('POST', `${B}/repos/${encodeURIComponent(repo)}/folders`, { paths }),
  untrackFolder: (repo: string, path: string) => req<CodeProjectRepos>('DELETE', `${B}/repos/${encodeURIComponent(repo)}/folders`, { path }),
  sessionRepos: (id: string) => req<CodeSessionRepos>('GET', `${B}/sessions/${encodeURIComponent(id)}/repos`),
  addSessionRepo: (id: string, path: string) => req<{ repos: CodeSessionRepo[] }>('POST', `${B}/sessions/${encodeURIComponent(id)}/repos`, { path }),
  layout: (repo: string) => req<CodeLayoutView>('GET', `${B}/repos/${encodeURIComponent(repo)}/layout`),
  approveLayout: (repo: string, cmds: { create?: string; remove?: string }) => req<CodeLayoutView>('POST', `${B}/repos/${encodeURIComponent(repo)}/layout/approve`, cmds),
  scripts: (repo: string) => req<CodeScriptsView>('GET', `${B}/repos/${encodeURIComponent(repo)}/scripts`),
  approveScripts: (repo: string) => req<CodeScriptsView>('POST', `${B}/repos/${encodeURIComponent(repo)}/scripts/approve`),
  revokeLayout: (repo: string) => req<CodeLayoutView>('DELETE', `${B}/repos/${encodeURIComponent(repo)}/layout/approve`),
  putConfig: (c: CodeConfig) => req<CodeConfig>('PUT', `${B}/config`, c),
  setPermissionDefault: (mode: CodePermissionId | null, confirmed: boolean) => req<CodeConfig>('PUT', `${B}/permission-default`, { mode, ...(confirmed ? { confirm: true } : {}) }),
  placement: () => req<PlacementView>('GET', `${B}/placement`),
  putPlacement: (p: CodePlacement) => req<PlacementView>('PUT', `${B}/placement`, p),
  candidates: (machineId?: string) => req<CodeCandidate[]>('GET', `${B}/repos/candidates${machineId ? `?machineId=${encodeURIComponent(machineId)}` : ''}`),
  addRepo: (path: string, machineId?: string) => req<CodeConfig & { repoId: string }>('POST', `${B}/repos`, { path, ...(machineId ? { machineId } : {}) }),
  /** Add a project (P25), server's own computer, owner only. Each answers like addRepo. */
  cloneRepo: (url: string) => req<CloneSnapshot>('POST', `${B}/repos/clone`, { url }),
  cloneStatus: (id: string) => req<{ clones: CloneSnapshot[] }>('GET', `${B}/repos/clones`).then((r) => r.clones.find((c) => c.id === id)),
  githubRepos: () => req<{ repos: { name: string; description: string; private: boolean }[] }>('GET', `${B}/repos/github`).then((r) => r.repos),
  cancelClone: (id: string) => req<CloneSnapshot>('POST', `${B}/repos/clones/${encodeURIComponent(id)}/cancel`),
  retryClone: (id: string) => req<CloneSnapshot>('POST', `${B}/repos/clones/${encodeURIComponent(id)}/retry`),
  createRepo: (name: string, remote?: 'private' | 'public') => req<CodeConfig & { repoId: string }>('POST', `${B}/repos/create`, { name, ...(remote ? { remote } : {}) }),
  initRepo: (id: string) => req<CodeConfig & { repoId: string }>('POST', `${B}/repos/${encodeURIComponent(id)}/init`),
  publishRepo: (id: string, visibility: 'private' | 'public') => req<{ ok: true; output: string }>('POST', `${B}/repos/${encodeURIComponent(id)}/publish`, { visibility }),
  /** The computers a session can run on, with online state and why one cannot. */
  machines: () => req<CodeMachinesRes>('GET', `${B}/machines`),
  /** Remember the last computer chosen (the new-session default). */
  setMachine: (machineId: string) => req<{ ok: true }>('PUT', `${B}/machine`, { machineId }),
  /** One folder of a computer for the folder picker; no path = its home. */
  browse: (machineId: string, path?: string) => req<CodeBrowseRes>('GET', `${B}/browse?machineId=${encodeURIComponent(machineId)}${path ? `&path=${encodeURIComponent(path)}` : ''}`),
  /** The repo's origin branches (`origin/main`), for the Base select. */
  branches: async (repoId: string) => (await req<{ branches: string[] }>('GET', `${B}/repos/${encodeURIComponent(repoId)}/branches`)).branches,
  /** The engines the New tab's coding composer offers, each with its readiness and models. */
  /** `machineId`: a computer other than the server: Claude Code, Codex and Cursor as that computer (or its own Tabs server) can run them. Omitted: this server's own list (the cached one). */
  engines: async (machineId?: string) => (await req<{ engines: CodeEngineView[] }>('GET', `${B}/start-engines${machineId ? `?machineId=${encodeURIComponent(machineId)}` : ''}`)).engines,
  /** The "/" menu's skills and commands for a repo (and the owner's own): names and one-line descriptions, read-only. */
  commands: (repoId?: string, engine?: string, fresh?: boolean) => req<CodeCommandsRes>('GET', `${B}/commands?${new URLSearchParams({ ...(repoId ? { repoId } : {}), ...(engine ? { engine } : {}), ...(fresh ? { fresh: '1' } : {}) })}`),
  /** One skill's instructions (no header) for "View instructions" and the `:name` expander. */
  skillBody: (name: string, repoId?: string, engine?: string) => req<SkillBodyRes>('GET', `${B}/skill-body?${new URLSearchParams({ name, ...(repoId ? { repoId } : {}), ...(engine ? { engine } : {}) })}`),
  /** The "@" list on the start page: files of a repo's checkout, secrets never in it. */
  repoFiles: async (repoId: string, q: string) => (await req<{ files: string[] }>('GET', `${B}/repos/${encodeURIComponent(repoId)}/files?q=${encodeURIComponent(q)}`)).files,
  /** A repo's git worktrees (the main checkout first): the start box offers the others to start in. */
  worktrees: (repoId: string) => req<{ path: string; branch?: string; head: string }[]>('GET', `${B}/repos/${encodeURIComponent(repoId)}/worktrees`),
  /** Local and remote branches of a repo, for the New tab's base picker. */
  repoRefs: (repoId: string) => req<{ refs: string[] }>('GET', `${B}/repos/${encodeURIComponent(repoId)}/refs`).then((r) => r.refs),
  /** Worktree setup progress and cancel for a start made with the same `setupId`. */
  setupView: (setupId: string) => req<CodeSetupView | null>('GET', `${B}/setup/${encodeURIComponent(setupId)}`),
  setupCancel: (setupId: string) => req<{ ok: true }>('POST', `${B}/setup/${encodeURIComponent(setupId)}/cancel`),
  cleanupReport: () => req<CodeCleanupReport | null>('GET', `${B}/cleanup/report`),
  cleanupRun: (dry = false) => req<CodeCleanupReport>('POST', `${B}/cleanup/run${dry ? '?dry=1' : ''}`),
  /** Owner only: start a session from the New tab (no start card; the owner's Enter is the approval). */
  start: (b: CodeStartReq) => req<CodeStartRes>('POST', `${B}/sessions`, b),
  /** What Claude Code offers in a repo (or the home folder) before any session: models, commands, agents, MCP servers, output styles. */
  caps: (repoId?: string) => req<CodeCaps>('GET', `${B}/caps${repoId ? `?repoId=${encodeURIComponent(repoId)}` : ''}`),
  /** Claude Code's own management, run for the owner: MCP servers, plugins, background sessions, doctor, sign-in. */
  cli: {
    mcp: (repoId?: string) => req<{ servers: NonNullable<CodeCaps['mcp']>; listing: string; error?: string }>('GET', `${B}/cli/mcp${repoId ? `?repoId=${encodeURIComponent(repoId)}` : ''}`),
    addMcp: (b: { name: string; config: Record<string, unknown>; scope: 'user' | 'project' | 'local'; repoId?: string }) => req<{ ok: true; output: string }>('POST', `${B}/cli/mcp`, b),
    removeMcp: (name: string, scope?: string, repoId?: string) => req<{ ok: true; output: string }>('DELETE', `${B}/cli/mcp/${encodeURIComponent(name)}?${new URLSearchParams({ ...(scope ? { scope } : {}), ...(repoId ? { repoId } : {}) })}`),
    mcpLogin: (name: string) => req<{ url?: string; out: string; jobId?: string }>('POST', `${B}/cli/mcp/${encodeURIComponent(name)}/login`, {}),
    mcpLogout: (name: string) => req<{ ok: true; output: string }>('POST', `${B}/cli/mcp/${encodeURIComponent(name)}/logout`, {}),
    plugins: () => req<{ plugins: unknown[]; marketplaces: unknown }>('GET', `${B}/cli/plugins`),
    plugin: (action: 'install' | 'enable' | 'disable' | 'uninstall' | 'update', plugin: string, scope?: 'user' | 'project' | 'local') => req<{ ok: true; output: string }>('POST', `${B}/cli/plugins`, { action, plugin, ...(scope ? { scope } : {}) }),
    addMarketplace: (source: string) => req<{ ok: true; output: string }>('POST', `${B}/cli/marketplaces`, { source }),
    removeMarketplace: (name: string) => req<{ ok: true; output: string }>('DELETE', `${B}/cli/marketplaces/${encodeURIComponent(name)}`),
    agents: () => req<{ agents: unknown[] }>('GET', `${B}/cli/agents`),
    agent: (id: string, action: 'stop' | 'rm' | 'logs' | 'respawn') => req<{ ok: true; output: string }>('POST', `${B}/cli/agents/${encodeURIComponent(id)}/${action}`, {}),
    doctor: () => req<{ ok: boolean; output: string }>('POST', `${B}/cli/doctor`, {}),
    auth: () => req<Record<string, unknown>>('GET', `${B}/cli/auth`),
    logout: () => req<{ ok: true; output: string }>('POST', `${B}/cli/auth/logout`, {}),
    setupToken: () => req<{ url?: string; out: string; jobId?: string }>('POST', `${B}/cli/setup-token`, {}),
    /** A sign-in started by mcpLogin or setupToken, to its end (where setup-token prints the token). */
    job: (id: string) => req<{ out: string; done: boolean; code?: number; url?: string }>('GET', `${B}/cli/jobs/${encodeURIComponent(id)}`),
    jobInput: (id: string, text: string) => req<{ ok: true }>('POST', `${B}/cli/jobs/${encodeURIComponent(id)}/input`, { text }),
  },
  /** `pages`: the coding tab's own read also asks for the browser pages the session opened (owner only; one browser lookup). */
  session: (id: string, pages?: boolean) => req<CodeSession>('GET', `${B}/sessions/${id}${pages ? '?pages=1' : ''}`),
  /** Ends the session's process (Force stop, `/end`). */
  stop: (id: string) => req<{ ok: true }>('POST', `${B}/sessions/${id}/stop`),
  /** Stops the current turn and keeps the session; queued messages go out next. Answers after the process confirms, or after 10 s (then the step says it is not responding). */
  interrupt: (id: string) => req<{ ok: true }>('POST', `${B}/sessions/${id}/interrupt`),
  /** Ends a usage-limit wait now. */
  /** Hand a session this computer drives on another computer to the Tabs server on that computer (one process throughout, history kept). */
  /** The one-time yes: link to that computer's own Tabs server and move the sessions driven there (they then keep going when this computer closes). */
  confirmLink: (machineId: string) => req<unknown>('POST', `${B}/machines/${encodeURIComponent(machineId)}/confirm-link`),
  move: (id: string) => req<{ peer: string; machine: string }>('POST', `${B}/sessions/${id}/move`),
  resumeNow: (id: string) => req<{ ok: true }>('POST', `${B}/sessions/${id}/resume-now`),
  /** Wakes a closed or failed session. Under low memory the server answers 200 `needsConfirmation`: that is thrown as the "resume anyway" prompt (the New tab's start does the same), and `confirm` sends the owner's yes. */
  resume: async (id: string, confirm = false) => {
    const r = await req<unknown>('POST', `${B}/sessions/${id}/resume`, confirm ? { confirm: true } : {})
    if (r && typeof r === 'object' && 'needsConfirmation' in r) throw new Error(`Only ${(r as CodeNeedsConfirm).freeMemoryPct}% of memory is free. Close other apps or sessions, or resume anyway.`)
    return r
  },
  term: (id: string, after = 0) => req<{ text: string; next: number; reset: boolean; source: 'pty' | 'log' }>('GET', `${B}/sessions/${id}/term?after=${after}`),
  /** The task's changes against its base, per file with a capped patch. 409 with a plain reason when the folder is gone. */
  diff: (id: string, o: { scope?: 'worktree'; base?: string; ws?: boolean; ctx?: number; file?: string; repo?: string } = {}) => {
    const q = new URLSearchParams()
    if (o.repo) q.set('repo', o.repo)
    if (o.scope) q.set('scope', o.scope)
    if (o.base) q.set('base', o.base)
    if (o.ws) q.set('w', '1')
    if (o.ctx !== undefined) q.set('u', String(o.ctx))
    if (o.file) q.set('file', o.file)
    return req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff${q.size ? `?${q}` : ''}`)
  },
  /** Branches (local and remote) the Diff view can compare against. */
  refs: (id: string, repo?: string) => req<{ refs: string[] }>('GET', `${B}/sessions/${id}/refs${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`),
  /** Diff v2 (owner only). The recorded turns of a session worktree; 409 when it is not one Tabs made. */
  checkpoints: (id: string) => req<{ turns: { turn: number; at: number }[]; latest: number | null; redo: { at: number; turn: number } | null; /** Why the list is empty for good (no worktree of its own). */ none?: string }>('GET', `${B}/sessions/${id}/checkpoints`),
  turnDiff: (id: string, turn: number, file?: string, ws = false) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff/turn/${turn}${file ? `?file=${encodeURIComponent(file)}${ws ? '&ws=1' : ''}` : ws ? '?ws=1' : ''}`),
  /** A run of turns: the start of `from` to the end of `to`. */
  turnsDiff: (id: string, from: number, to: number, file?: string, ws = false) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff/turns?from=${from}&to=${to}${file ? `&file=${encodeURIComponent(file)}` : ''}${ws ? '&ws=1' : ''}`),
  commits: (id: string, repo?: string) => req<{ commits: { sha: string; at: string; subject: string }[] }>('GET', `${B}/sessions/${id}/commits${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`),
  commitDiff: (id: string, sha: string, file?: string, repo?: string) => req<{ base: string; files: CodeDiffFile[] }>('GET', `${B}/sessions/${id}/diff/commit/${sha}${file || repo ? `?${new URLSearchParams({ ...(file ? { file } : {}), ...(repo ? { repo } : {}) })}` : ''}`),
  /** Dry run of Undo (or Redo): exactly which files would change. Writes nothing. */
  undoPlan: (id: string, kind: 'undo' | 'redo', turn?: number) => req<UndoPlan>('GET', `${B}/sessions/${id}/undo-plan?kind=${kind}${turn ? `&turn=${turn}` : ''}`),
  /** Put back what `turn` changed (only that turn's files). Refuses whole when anything changed since. */
  undoTurn: (id: string, turn: number) => req<UndoPlan>('POST', `${B}/sessions/${id}/undo-turn`, { turn }),
  /** Rewind to the end of a turn: the turns that can be rewound to, and where each ended in the event log. */
  rewindPoints: (id: string) => req<{ points: { turn: number; seq: number; conversation: boolean; /** False: nothing is recorded for the files, only the conversation can go back. */ files?: boolean }[]; /** Why there can be none (no worktree of its own). */ none?: string }>('GET', `${B}/sessions/${id}/rewind-points`),
  rewindPlan: (id: string, turn: number) => req<RewindPlan>('GET', `${B}/sessions/${id}/rewind-plan?turn=${turn}`),
  rewind: (id: string, turn: number, files = true) => req<UndoPlan & { conversation: boolean; conversationNote: string | null }>('POST', `${B}/sessions/${id}/rewind`, { turn, ...(files ? {} : { files: false }) }),
  redoTurn: (id: string) => req<UndoPlan>('POST', `${B}/sessions/${id}/redo-turn`, {}),
  /** Every coding session (all Bots), for the Stage's Sessions list. */
  sessions: (o: { settled?: false } = {}) => req<CodeSession[]>('GET', `${B}/sessions?light=1${o.settled === false ? '&settled=0' : ''}`),
  /** The Archive page's list: archived sessions only. */
  archivedSessions: () => req<CodeSession[]>('GET', `${B}/sessions?light=1&archived=1`),
  /** One page of Settled (the server pages it): newest settled first, or by creation. */
  settledPage: (offset: number, limit: number, sort: 'updated' | 'created') => req<{ rows: CodeSession[]; total: number }>('GET', `${B}/settled?offset=${offset}&limit=${limit}&sort=${sort}`),
  /** `until` is a time in ms (or SNOOZE_FOREVER); null wakes it. */
  snooze: (id: string, until: number | null) => req<CodeSession>('POST', `${B}/sessions/${id}/snooze`, { until }),
  archive: (id: string, on: boolean) => req<CodeSession>('POST', `${B}/sessions/${id}/archive`, { on }),
  autoSettle: (id: string, never: boolean) => req<CodeSession>('POST', `${B}/sessions/${id}/auto-settle`, { never }),
  /** Full-text search over Tabs sessions (owner only). */
  search: (q: string) => req<CodeSearchHit[]>('GET', `${B}/search?q=${encodeURIComponent(q)}`),
  unread: (id: string, on: boolean) => req<CodeSession>('POST', `${B}/sessions/${id}/unread`, { on }),
  /** Owner only: free-text tags (the Tags dialog). */
  tags: (id: string, tags: string[]) => req<CodeSession>('POST', `${B}/sessions/${id}/tags`, { tags }),
  pin: (id: string, on: boolean) => req<CodeSession>('POST', `${B}/sessions/${id}/pin`, { on }),
  /** Owner only: rename (one line, 1 to 200 characters). */
  rename: (id: string, title: string) => req<CodeRenameRes>('PATCH', `${B}/sessions/${encodeURIComponent(id)}`, { title }),
  /** Owner only: remove a stopped session and its worktree. 409 while live or for a scratch session. */
  del: (id: string) => req<{ ok: true }>('DELETE', `${B}/sessions/${encodeURIComponent(id)}`).finally(() => { forgetSession(id); forgetKept(id) }), // a deleted session leaves nothing cached
  settle: (id: string, on: boolean) => req<CodeSession>('POST', `${B}/sessions/${id}/settle`, { on }),
  /** The owner's drag order of the pinned sessions, first to last. */
  manualOrder: (ids: string[]) => req<{ ok: true }>('POST', `${B}/sessions/manual-order`, { ids }),
  pinOrder: (ids: string[]) => req<{ ok: true }>('POST', `${B}/sessions/pin-order`, { ids }),
  /** A fresh title from the first brief. */
  regenTitle: (id: string) => req<{ title: string }>('POST', `${B}/sessions/${id}/regen-title`, {}),
  groups: () => req<CodeGroup[]>('GET', `${B}/groups`),
  createGroup: (name: string, color: string) => req<CodeGroup>('POST', `${B}/groups`, { name, color }),
  patchGroup: (id: string, p: { name?: string; color?: string; pinned?: boolean }) => req<CodeGroup>('PATCH', `${B}/groups/${id}`, p),
  deleteGroup: (id: string) => req<{ ok: true }>('DELETE', `${B}/groups/${id}`),
  setGroup: (id: string, groupId: string | null) => req<CodeSession>('POST', `${B}/sessions/${id}/group`, { groupId }),
  /** Repo id -> the repository its folder is a checkout of (origin remote), for Group by repository. */
  identities: () => req<Record<string, string | null>>('GET', `${B}/repo-identities`),
  /** The pull requests on a session (the one it opened plus those linked by hand). */
  linkedPrs: (id: string) => req<CodeLinkedPr[]>('GET', `${B}/sessions/${encodeURIComponent(id)}/prs`),
  linkPr: (id: string, url: string) => req<CodeLinkedPr[]>('POST', `${B}/sessions/${encodeURIComponent(id)}/prs`, { url }),
  unlinkPr: (id: string, url: string) => req<CodeLinkedPr[]>('DELETE', `${B}/sessions/${encodeURIComponent(id)}/prs`, { url }),
  /** The owner's own Claude Code and Codex sessions for an approved repo (read-only). */
  nativeSessions: (repo: string) => req<NativeListing>('GET', `${B}/import?repo=${encodeURIComponent(repo)}`),
  nativeTranscript: (engine: NativeEngine, id: string) => req<NativeTranscript>('GET', `${B}/import/transcript?engine=${engine}&id=${encodeURIComponent(id)}`),
  /** CLI sessions outside Tabs that are not imported: running `claude` in any folder, and recent ones in approved repos. */
  terminalSessions: () => req<TerminalRow[]>('GET', `${B}/import/terminals`),
  allSessions: () => req<(TerminalRow & { adopted?: string; messages: number })[]>('GET', `${B}/import/all`),
  adopt: (engine: NativeEngine, id: string, repo: string, botId: string) => req<{ session: CodeSession; already: boolean; warning?: string }>('POST', `${B}/import/adopt`, { engine, id, repo, botId }),
}
export type RewindPlan = UndoPlan & { /** Why only the files are rewound (null: the conversation is cut too). */ conversationNote: string | null; /** No file checkpoints for this session: only the conversation goes back. */ filesOff?: boolean }
export interface UndoPlan { restore: string[]; remove: string[]; skipped: { path: string; reason: string }[]; conflicts?: { path: string; reason: string }[]; notes: string[] }

/** Other computers' Tabs servers this one is linked to. They own the sessions started on them; this app lists and drives those through its own server (owner only). */
export const peersApi = {
  list: () => req<CodePeer[]>('GET', `${B}/peers`),
  link: (b: { url: string; code: string; name?: string }) => req<CodePeer>('POST', `${B}/peers`, b),
  retry: (id: string) => req<CodePeer>('POST', `${B}/peers/${encodeURIComponent(id)}/retry`),
  unlink: (id: string) => req<{ ok: true }>('DELETE', `${B}/peers/${encodeURIComponent(id)}`),
}
