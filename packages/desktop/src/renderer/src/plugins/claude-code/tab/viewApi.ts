import type { CodeLineageItem, CodeReviewRes, CodeProjectAction } from '@boathouse/protocol'
import { getConnection, rawFetch, rawOk, req } from '../../../api'
import { bearerProtocol, wsUrl } from '../../computer/screen'

const B = '/api/claude-code/sessions'
/** `host:<id>` names a host folder the owner approved (read-only tree routes); anything else is a session. */
export const HOST = 'host:'
const at = (id: string) => (id.startsWith(HOST) ? `/api/claude-code/host-folders/${encodeURIComponent(id.slice(HOST.length))}` : `${B}/${encodeURIComponent(id)}`)

export interface ShellInfo { /** Set for a paired phone the owner shared this terminal with: it watches, it does not type. */ readOnly?: true; id: string; kind: 'shell' | 'script'; title: string; script?: string; /** Set when the shell runs on another computer (through its daemon). */ machineId?: string; machineLabel?: string; cwd?: string; startedAt: number; live: boolean; exitCode: number | null; /** The command in front in it now (its tab label); absent at a prompt. */ running?: string; /** Claude Code is running in it now. */ claude?: true; /** Bots it was handed to. */ bots?: string[]; /** Loaded from disk after a server restart: history only until the owner opens it (then respawnShell starts a fresh login shell). */ restored?: true }
export interface FileEntry { name: string; path: string; kind: 'dir' | 'file' | 'link'; size?: number; ignored?: boolean; blocked?: boolean }
export interface GrepSlice { job: string; hits: { path: string; line: number; text: string; ranges: [number, number][] }[]; next: number; files: number; truncated: boolean; done: boolean; error?: string }
export interface Listing { path: string; entries: FileEntry[]; truncated: boolean }
/** `version` only on a whole text file the owner may edit: a save hands it back, and the server refuses if the file changed since. */
export interface Preview { path: string; size: number; binary: boolean; truncated: boolean; text: string; version?: string; /** Last change on disk (ms). */ mtimeMs?: number; /** Set when the file is not UTF-8: the charset it was decoded from (read only). */ encoding?: string }
/** One slice of a large text file; `next` is the offset to ask for after it (null at the end). */
export interface Slice { path: string; size: number; offset: number; next: number | null; binary: boolean; text: string }
export interface ScriptInfo { name: string; command: string; pre?: string; post?: string }
/** `pmPath` is the package manager's absolute path outside the worktree (null with `pmError` when there is none); `changed` lists package-manager files that differ from the session's base. */
export interface Scripts { pm: string; pmPath: string | null; pmError?: string; scripts: ScriptInfo[]; baseKnown: boolean; changed: string[] }
/** One action of the project's `.tabs/project.json`; `live` are servers it started (their preview URL). */
export type ProjectAction = CodeProjectAction
export interface ProjectActions { actions: ProjectAction[]; auto: boolean; live: { id: string; previewUrl: string }[] }
export interface TermPage { text: string; next: number; reset: boolean; source: 'pty' | 'log' }

export interface Details {
  machine: string; cwd: string; editors: { id: string; label: string }[]; live: boolean; forge?: string; folderGone: boolean
  branch?: string
  /** The session works in its own git worktree, not the project's own folder. */
  worktree?: boolean
  /** Commits behind and ahead of origin (sessions on another computer only; for the others the git view says). */
  behind?: number; ahead?: number
  /** `base` null = nothing to compare with, so these are the uncommitted changes. */
  changes?: { add: number; del: number; files: number; base: string | null }
}
export interface ServerPort { port: number; pid: number; process: string }
export type LineageItem = CodeLineageItem
/** The Details panel's routes (owner only). */
export const detailsApi = {
  get: (id: string) => req<Details>('GET', `${at(id)}/details`),
  branches: (id: string) => req<{ current: string; branches: string[]; remote?: string[] }>('GET', `${at(id)}/branches`),
  switchBranch: (id: string, name: string, create?: boolean) => req<{ branch: string }>('POST', `${at(id)}/branch`, { name, ...(create ? { create } : {}) }),
  checkoutPr: (id: string, pr: string) => req<{ branch: string; line: string }>('POST', `${at(id)}/checkout-pr`, { pr }),
  pull: (id: string) => req<{ line: string }>('POST', `${at(id)}/pull`, {}),
  stopServer: (id: string, pid: number, port: number) => req<{ ok: boolean }>('POST', `${at(id)}/ports/stop`, { pid, port }),
  ports: async (id: string) => (await req<{ ports: ServerPort[] }>('GET', `${at(id)}/ports`)).ports,
  lineage: async (id: string) => (await req<{ items: LineageItem[] }>('GET', `${at(id)}/lineage`)).items,
}

/** The Terminal and Files views' routes. All owner-only on the server (a phone gets 403). */
export const viewApi = {
  actions: (id: string) => req<ProjectActions>('GET', `${at(id)}/actions`),
  /** `command` is the text the owner saw: the server refuses (409) if the project file says something else now. */
  runAction: (id: string, aid: string, command: string) => req<{ ok: boolean; code: number | null; output: string; previewUrl?: string; running?: boolean; timedOut?: boolean }>('POST', `${at(id)}/actions/${encodeURIComponent(aid)}/run`, { command }),
  stopAction: (id: string, aid: string) => req<{ stopped: boolean }>('DELETE', `${at(id)}/actions/${encodeURIComponent(aid)}/run`),
  scripts: (id: string) => req<Scripts>('GET', `${at(id)}/scripts`),
  files: (id: string, path: string, ignored: boolean) => req<Listing>('GET', `${at(id)}/files?path=${encodeURIComponent(path)}${ignored ? '&ignored=1' : ''}`),
  find: async (id: string, q: string) => { const r = await req<{ files: string[]; ranges?: [number, number][][] }>('GET', `${at(id)}/find?q=${encodeURIComponent(q)}`); return r.files.map((path, i) => ({ path, ranges: r.ranges?.[i] ?? [] })) },
  /** Content search: the first slice comes within about 250 ms; while `done` is false, ask `grepMore` with `job` and `next` for the rest. */
  grep: (id: string, q: string, o: { matchCase: boolean; word: boolean; regex: boolean }) => req<GrepSlice>('GET', `${at(id)}/grep?q=${encodeURIComponent(q)}${o.matchCase ? '&case=1' : ''}${o.word ? '&word=1' : ''}${o.regex ? '&regex=1' : ''}`),
  grepMore: (id: string, job: string, since: number) => req<GrepSlice>('GET', `${at(id)}/grep/${encodeURIComponent(job)}?since=${since}`),
  grepCancel: (id: string, job: string) => req<{ ok: boolean }>('DELETE', `${at(id)}/grep/${encodeURIComponent(job)}`),
  file: (id: string, path: string) => req<Preview>('GET', `${at(id)}/file?path=${encodeURIComponent(path)}`),
  range: (id: string, path: string, offset: number) => req<Slice>('GET', `${at(id)}/file/range?path=${encodeURIComponent(path)}&offset=${offset}`),
  /** Bytes of an image, video or audio file. */
  /** InspectView asks `${base}/inspect`: the ZIP's path is one segment of it. */
  zipBase: (id: string, path: string) => `${at(id)}/zip/${encodeURIComponent(path)}`,
  raw: async (id: string, path: string): Promise<Blob> => (await rawOk(await rawFetch(`${at(id)}/file/raw?path=${encodeURIComponent(path)}`, { timeoutMs: 10 * 60_000 }))).blob(),
  /** Bytes of any file the tree may read (the context menu's Download). */
  download: async (id: string, path: string): Promise<Blob> => (await rawOk(await rawFetch(`${at(id)}/file/download?path=${encodeURIComponent(path)}`, { timeoutMs: 10 * 60_000 }))).blob(),
  saveFile: (id: string, path: string, text: string, version: string) => req<{ path: string; size: number; version: string }>('PUT', `${at(id)}/file`, { path, text, version }),
  shells: (id: string) => req<ShellInfo[]>('GET', `${at(id)}/shells`),
  startShell: (id: string, body: { script?: string; /** The script body the owner confirmed; the server refuses the run when package.json says something else now. */ command?: string; cols?: number; rows?: number } = {}) => req<ShellInfo>('POST', `${at(id)}/shells`, body),
  /** Owner only: let a Bot read and type into a terminal while Claude Code runs in it, or take it back. */
  handShell: (id: string, sid: string, botId: string) => req<ShellInfo>('POST', `${at(id)}/shells/${encodeURIComponent(sid)}/bots`, { botId }),
  takeBackShell: (id: string, sid: string, botId: string) => req<ShellInfo>('DELETE', `${at(id)}/shells/${encodeURIComponent(sid)}/bots/${encodeURIComponent(botId)}`),
  /** A restored terminal opened by the owner: a fresh login shell in the folder, history kept above it. Nothing that ran before runs again. */
  respawnShell: (id: string, sid: string, size?: { cols: number; rows: number }) => req<ShellInfo>('POST', `${at(id)}/shells/${encodeURIComponent(sid)}/respawn`, size ?? {}),
  closeShell: (id: string, sid: string) => req<{ ok: true }>('DELETE', `${at(id)}/shells/${encodeURIComponent(sid)}`),
  shellTerm: (id: string, sid: string, after = 0) => req<TermPage>('GET', `${at(id)}/shells/${encodeURIComponent(sid)}/term?after=${after}`),
  /** The live socket of an owner terminal. The token travels as a subprotocol, never in the URL. */
  shellSocket: async (id: string, sid: string): Promise<WebSocket> => {
    const c = await getConnection()
    const ws = new WebSocket(wsUrl(c.url, `${at(id)}/shells/${encodeURIComponent(sid)}/ws`), [bearerProtocol(c.token)])
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => { ws.close(); no(new Error('ws timeout')) }, 5000)
      ws.onopen = () => { clearTimeout(t); ok() }
      ws.onerror = ws.onclose = () => { clearTimeout(t); no(new Error('ws')) }
    })
    ws.onerror = ws.onclose = null
    return ws
  },
}

/** The Review guide view's routes (owner only). `POST guide` is the only model call, made on the press of "Write guide". */
export const reviewApi = {
  get: (id: string) => req<CodeReviewRes>('GET', `${at(id)}/review`),
  write: (id: string) => req<CodeReviewRes>('POST', `${at(id)}/review/guide`),
}

export interface HostFolder { id: string; path: string; label: string }
/** Folders outside the workspace the owner approved for the Files view (read only). Adding sends the path from the native folder dialog; the server checks and resolves it. */
export const hostApi = {
  list: async () => (await req<{ folders: HostFolder[] }>('GET', '/api/claude-code/host-folders')).folders,
  add: (path: string) => req<HostFolder>('POST', '/api/claude-code/host-folders', { path }),
  remove: (id: string) => req<{ ok: true }>('DELETE', `/api/claude-code/host-folders/${encodeURIComponent(id)}`),
}
