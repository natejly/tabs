import type { LibraryItem, OwnerSite, SearchEngineId } from '@boathouse/protocol'
import { panelItemOf } from './library'
import { webLabel, webTarget } from '../../../shared/webUrl'
import { commandScore, textScore, type OCommand } from './omnibox'
import { itemFor, type OpenItem, type StageItem } from './stage'
import { t } from '../../../shared/i18n'
import type { PanelItem } from './panel'

/**
 * The Open box (⌘T): what it offers and what each row does. Pure (the UI is components/OpenBox.tsx).
 * Empty text: three actions, then the owner's Chrome bookmarks and recent pages (nothing there until something is imported).
 * Typed text: what Enter does first (go to the address, or search), then Library files, open pages to switch to, the Bot's Computer (screen, then sessions), history, and bookmarks.
 * Empty text also offers New coding session and the Computer group.
 */
export type BoxAct =
  | { do: 'web'; url?: string }
  | { do: 'files' }
  | { do: 'library' }
  | { do: 'switch'; id: string }
  | { do: 'item'; item: OpenItem }
  /** A Bot's computer screen (the Computer segment today; a `computer` tab kind comes in a later PR). */
  | { do: 'screen'; botId: string }
  /** A Bot: its chat. */
  | { do: 'bot'; botId: string }
  /** A message found in a chat: that chat, scrolled to it. */
  | { do: 'chat'; botId: string; entryId?: string }
  /** Put text in the chat composer and focus it. Never sends. */
  | { do: 'prefill'; text: string }
  /** Open the Bot's Sessions panel with the coding composer focused. */
  | { do: 'compose' }
  /** The New tab becomes a login-shell terminal in the owner's home folder (claude-code plugin's `terminal` tab kind). */
  | { do: 'terminal' }
  /** An app command (`>`): lib/useCommands.ts runs it. */
  | { do: 'cmd'; c: OCommand }
/** What a row is, for its leading icon (components/OpenBox.tsx). */
export type BoxKind = 'page' | 'file' | 'doc' | 'preview' | 'code' | 'computer' | 'terminal' | 'bot' | 'setting' | 'command'
export type SessionStatus = 'running' | 'done' | 'failed' | 'stopped'
export interface BoxRow { id: string; group: 'Open' | 'Shortcuts' | 'Commands' | 'Bookmarks' | 'Recent' | 'Pages open' | 'Chats' | 'Sessions' | 'Computer' | 'Servers' | 'History' | 'Files'; kind: BoxKind; /** The grey type word at the row's right edge. */ hint: string; label: string; sub?: string; /** Colours the right-hand word: ok, warn, bad or info. */ tone?: string; /** A coding session's status dot: its tone, `run` while it works, or `idle`. */ dot?: string; /** The right-aligned word on the New tab: an age, or a state. */ age?: string; /** The New tab's leading icon when the kind's own is not enough: a Library file's type, a session's state ('spinner' is drawn by the page). */ ico?: 'file' | 'sheet' | 'code' | 'panel' | 'canvas' | 'check' | 'x' | 'spinner'; /** A green Live dot (a Bot's screen). */ live?: boolean; /** The slash aliases that reach this row ("/t /term"), shown on the New tab while typing `/`. */ alias?: string; url?: string; status?: SessionStatus; /** A Library file's item, for its preview tile on the New tab. */ file?: PanelItem; act: BoxAct; }

/** A browser page that is open on the Stage: the owner's browser (`web`) or a Bot's own browser (`browser`, the Bot drives it). */
export interface OPage { tabId: string; kind: 'web' | 'browser'; ref: string; botId: string; title: string; host: string; url: string; driven: boolean }
const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
/** The open browser pages, from the Stage's items. `urlOf` is webTab.webUrlOf (a page's ref is an id, its address lives in a store). Blank pages are not pages yet. */
export function pagesOf(items: StageItem[], urlOf: (ref: string) => string): OPage[] {
  return items.flatMap((t): OPage[] => {
    if (t.kind === 'web') { const url = urlOf(t.ref); const host = hostOf(url); return url ? [{ tabId: t.id, kind: 'web', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'New page' ? t.title : host || url, host, url, driven: false }] : [] }
    if (t.kind === 'browser') { const url = /^https?:\/\//i.test(t.ref) ? t.ref : ''; const host = hostOf(url); return [{ tabId: t.id, kind: 'browser', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'Browser' ? t.title : host, host, url, driven: true }] }
    return []
  })
}

/** A coding or terminal session of the selected Bot: a `cli` task, or a coding terminal with no task. */
export interface BoxSession { id: string; botId: string; title: string; status: SessionStatus; /** A coding terminal that is not a coding-agent task. */ terminal?: boolean; startedAt: number; /** The repo or folder it works in. */ repo?: string; /** Its state in a word, when it has one to tell. */ pill?: { label: string; tone?: string }; /** Its status dot (BoxRow `dot`). */ dot?: string; /** Its place on the empty New tab, lowest first; absent: found by typing only. */ rank?: number; /** Its Bot is another computer's, not one of this app's: the main Bot's page shows it. */ away?: boolean }
/** The selected Bot's computer: its screen (when it has a box), and its sessions. */
/** A listening local server: its port, process name and folder. `ours` is a terminal or agent of this app. */
export interface LocalServer { port: number; pid: number; name: string; cwd?: string; ours: boolean }
/** A dev server on a linked server (tunnel.ts); `localPort` once it is forwarded to this computer's localhost. */
export interface RemoteServer { peer: string; peerName: string; port: number; name: string; folder?: string; localPort?: number; forwardId?: string }
export interface BoxComputer { screens: { botId: string; name: string; state: string }[]; sessions: BoxSession[] }
export interface LibFile { item: PanelItem; botId: string; updatedAt: number; /** What it is, in a word ("PDF", "Note"). */ type?: string; /** A Google file: it opens at this address. */ url?: string }
/** A tab that is open on the Stage and is not a web page: a file, a document, a terminal. */
export interface OTab { tabId: string; botId: string; title: string; type: string }
/** A chat the typed text found: a Bot by name, or one message. */
export interface BoxChat { botId: string; title: string; sub: string; entryId?: string }

/** A Library item as the box lists it; undefined for what cannot be opened. */
export function libFileOf(i: LibraryItem, fallbackBot: string): LibFile | undefined {
  const item = panelItemOf(i) ?? (i.external ? { type: 'file' as const, id: i.id, title: i.title } : undefined)
  if (!item || item.type === 'attachment') return undefined
  return { item, botId: i.agentId ?? fallbackBot, updatedAt: i.updatedAt ?? 0, type: libType(i), ...(i.external ? { url: i.external.url } : {}) }
}
/** What a Library item is, in a word. */
export function libType(i: Pick<LibraryItem, 'kind' | 'title' | 'mime' | 'open'>): string {
  if (i.open?.type === 'ui') return t('Widget')
  if (i.kind === 'canvas') return t('Canvas')
  if (i.kind === 'google') return /spreadsheet/.test(i.mime ?? '') ? t('Spreadsheet') : /presentation/.test(i.mime ?? '') ? t('Slides') : t('Document')
  const e = extOf(i.title)
  if (e === 'md' || e === 'markdown' || e === 'txt') return t('Note')
  if (e === 'pdf') return t('PDF')
  if (/^(png|jpe?g|gif|webp|svg|heic|avif)$/.test(e)) return t('Image')
  if (/^(csv|tsv|xlsx?)$/.test(e)) return t('Spreadsheet')
  if (e === 'html' || e === 'htm') return t('Page')
  if (i.kind === 'doc' || /^docx?$/.test(e)) return t('Document')
  if (/^pptx?$/.test(e)) return t('Slides')
  return CODE_EXT.has(e) ? t('Code') : t('File')
}
export interface BoxSource {
  /** Bookmarks and visited pages matched to the typed text by desktop main. */
  sites: OwnerSite[]
  home: { bookmarks: OwnerSite[]; recent: OwnerSite[] }
  /** The Bot's most visited sites (main/chromeOwner top, filed by the Bot's own tabs): the tiles on the New tab. */
  top?: OwnerSite[]
  /** The main Bot's New tab is the owner's own browser: history, bookmarks and open pages match there as in any browser. */
  own?: boolean
  /** Whether the Library has answered yet. Given, the empty New tab keeps the Library's place while it waits and says so when there is nothing. */
  library?: 'loading' | 'ready'
  /** Library items the server matched to the typed text (their contents, or older than the list in hand). */
  found?: LibFile[]
  /** Open tabs that are not web pages. */
  tabs?: OTab[]
  chats?: BoxChat[]
  /** Coding sessions of every project. */
  codeSessions?: BoxSession[]
  pages: OPage[]
  files: LibFile[]
  computer?: BoxComputer
  /** Dev servers listening on this computer (server route /api/boathouse-browser/servers). */
  servers?: LocalServer[]
  /** "Show all" was pressed: every local server, not the first three. */
  allServers?: boolean
  /** Dev servers on linked servers whose Port forwarding setting is on. */
  remote?: RemoteServer[]
  /** Linked servers; `any` is set when that server lets a typed port through (Port forwarding: Any port). */
  peers?: { id: string; name: string; any?: boolean }[]
  /** False when coding is off or the open chat is not a Bot: no Sessions panel, so no "Start a coding task…" row. */
  coding?: boolean
  /** The claude-code plugin is on: the New tab offers "New terminal". */
  terminal?: boolean
  engine?: SearchEngineId
  /** The file picker row ("Open a file…") was chosen: list files instead of the actions. */
  fileMode?: boolean
  /** App commands for `>` (lib/useCommands.ts). */
  commands?: OCommand[]
  /** The Bot whose New tab this is (its screen and sessions show). */
  botId?: string
}
export interface BoxModel { actions: BoxRow[]; computer: BoxRow[]; bookmarks: BoxRow[]; recent: BoxRow[]; results: BoxRow[]; all: BoxRow[] }

const ACTIONS: BoxRow[] = [
  { id: 'new', group: 'Open', kind: 'page', hint: 'Page', label: 'New browser page', sub: 'A blank page', act: { do: 'web' } },
  { id: 'file', group: 'Open', kind: 'file', hint: 'File', label: 'Open a file…', sub: 'Your Library files', act: { do: 'files' } },
  { id: 'lib', group: 'Open', kind: 'doc', hint: 'Library', label: 'From Library', sub: 'Browse everything', act: { do: 'library' } },
]
/** The "New coding session" row: it opens the Sessions panel with the composer focused and starts nothing. */
const codeStarter = (): BoxRow => ({ id: 'newcode', group: 'Open', kind: 'code', hint: 'Coding', label: 'Start a coding task…', sub: 'In the Coding panel', act: { do: 'compose' } })
/** The one place a session becomes a Stage item. TODO(browser-mode 1.6): a dedicated `code` tab kind replaces the viewer item (kind 'viewer', ref `code:<id>`) with the attached terminal. */
export const sessionItem = (s: Pick<BoxSession, 'id' | 'botId' | 'title' | 'terminal'>): OpenItem => itemFor({ type: 'code', id: s.terminal ? `term:${s.id}` : s.id, title: s.title }, s.botId)
const STATUS_WORD: Record<SessionStatus, string> = { running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' }
const codeRow = (): BoxRow => ({ id: 'startcode', group: 'Computer', kind: 'code', hint: 'Coding', label: 'Start coding session', act: { do: 'compose' } })
/** "Forward a port": `forward 8080` (or `fwd 8080`) on the New tab; a port from 1024 up, or null. */
export const typedPort = (q: string): number | null => { const m = /^(?:forward|fwd)\s+(\d{4,5})$/i.exec(q.trim()); const n = m ? Number(m[1]) : 0; return n >= 1024 && n <= 65535 ? n : null }
/** The typed port on each linked server that allows it, as server rows (an existing forward of it keeps its address). */
export const typedRemote = (q: string, peers: BoxSource['peers'], have: RemoteServer[] = []): RemoteServer[] => {
  const port = typedPort(q)
  return port === null ? [] : (peers ?? []).filter((p) => p.any).map((p) => have.find((h) => h.peer === p.id && h.port === port) ?? { peer: p.id, peerName: p.name, port, name: 'Port you typed' })
}
const serverRow = (v: LocalServer): BoxRow => ({ id: `server-${v.pid}-${v.port}`, group: 'Servers', kind: 'page', hint: 'Server', label: `localhost:${v.port}`, sub: [v.name, v.cwd?.split('/').pop()].filter(Boolean).join(' · '), url: `http://localhost:${v.port}`, act: { do: 'web', url: `http://localhost:${v.port}` } })
const remoteRow = (v: RemoteServer): BoxRow => ({ id: `remote-${v.peer}-${v.port}`, group: 'Servers', kind: 'page', hint: 'Server', label: v.localPort ? `localhost:${v.localPort}` : `${v.peerName}:${v.port}`, sub: [v.localPort ? `${v.peerName}:${v.port}` : 'Forward to localhost', v.name, v.folder].filter(Boolean).join(' · '), ...(v.localPort ? { url: `http://localhost:${v.localPort}`, act: { do: 'web' as const, url: `http://localhost:${v.localPort}` } } : { act: { do: 'web' as const } }) })
const termRow = (): BoxRow => ({ id: 'newterm', group: 'Computer', kind: 'terminal', hint: 'Terminal', label: 'New terminal', sub: 'A shell in your home folder', act: { do: 'terminal' } })
const screenRow = (c: BoxComputer['screens'][number]): BoxRow => ({ id: `screen-${c.botId}`, group: 'Computer', kind: 'computer', hint: 'Computer', label: `${c.name}'s computer`, sub: c.state === 'running' ? 'Live' : 'Stopped', live: c.state === 'running', age: c.state === 'running' ? 'Live' : 'Stopped', act: { do: 'screen', botId: c.botId } })
const sessionRow = (s: BoxSession): BoxRow => ({ id: `session-${s.id}`, group: 'Computer', kind: s.terminal ? 'terminal' : 'code', hint: s.terminal ? 'Terminal' : 'Coding', ico: s.terminal ? undefined : s.status === 'running' ? 'spinner' : s.status === 'done' ? 'check' : s.status === 'failed' ? 'x' : undefined, label: s.title, sub: [STATUS_WORD[s.status], s.repo].filter(Boolean).join(' · '), age: s.status === 'running' ? 'Running' : `${STATUS_WORD[s.status][0]!.toUpperCase()}${STATUS_WORD[s.status].slice(1)} ${ago(s.startedAt, Date.now())}`, status: s.status, act: { do: 'item', item: sessionItem(s) } })
/** The empty New tab's coding sessions: the list comes in order (newTab.ts); a title, a state when there is one to tell, and how long ago. */
const NTP_CODING = 8
const codingRow = (s: BoxSession, now: number): BoxRow => ({ ...sessionRow(s), ico: undefined, sub: s.repo, dot: s.dot ?? 'idle', age: [s.pill?.label, ago(s.startedAt, now)].filter(Boolean).join(' · '), ...(s.pill?.tone ? { tone: s.pill.tone } : {}) })
/** The Computer group: screens, then sessions (running first, then newest), narrowed by the typed text. */
export function computerRows(c: BoxComputer | undefined, q: string, cap: number): BoxRow[] {
  if (!c) return []
  const ok = (r: BoxRow) => !q || [r.label, r.hint, r.sub ?? ''].some((t) => textScore(q, t) > 0)
  // Active first (a live screen, a running session), then the rest: sessions newest first, stopped screens last.
  const live = c.screens.filter((x) => x.state === 'running').map(screenRow)
  const run = c.sessions.filter((x) => x.status === 'running').sort((a, b) => b.startedAt - a.startedAt).map(sessionRow)
  const rest = c.sessions.filter((x) => x.status !== 'running').sort((a, b) => b.startedAt - a.startedAt).map(sessionRow)
  return [...live, ...run, ...rest, ...c.screens.filter((x) => x.state !== 'running').map(screenRow)].filter(ok).slice(0, cap)
}
const commandRow = (c: OCommand): BoxRow => ({ id: `cmd-${c.id}`, group: 'Commands', kind: 'command', hint: c.create ? 'New' : 'Command', label: c.label, sub: c.detail, age: c.shortcut, act: { do: 'cmd', c } })
const siteRow = (s: OwnerSite, group: BoxRow['group'], i: number): BoxRow => ({ id: `${group}-${i}-${s.url}`, group, kind: 'page', hint: 'Page', label: s.title || webLabel(s.url), sub: webLabel(s.url), url: s.url, act: { do: 'web', url: s.url } })
/** A Library item's name for people: a path (`shares/solutions-to-5-1.html`) shows as its file name without the extension. The path stays in the title for search. */
export const displayName = (title: string): string => (title.includes('/') || /\.html?$/i.test(title) ? title.split('/').pop()!.replace(/\.html?$/i, '') : title)
/** The New tab's Library rows: documents lose their extension too (.md, .html, .txt); code and data files (fixtures.json) keep it. */
export const docName = (title: string): string => displayName(title).replace(/\.(md|markdown|txt)$/i, '')
const extOf = (t: string): string => /\.([a-z0-9]+)$/i.exec(t)?.[1]?.toLowerCase() ?? ''
const CODE_EXT = new Set(['json', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'sh', 'css', 'yaml', 'yml', 'xml', 'sql', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'swift', 'toml'])
/** A Library file's icon by type: a document, a sheet (csv, xlsx), code and data (`<>`), or an html page. */
export const fileIcon = (title: string): NonNullable<BoxRow['ico']> => { const e = extOf(title); return e === 'csv' || e === 'tsv' || e === 'xlsx' || e === 'xls' ? 'sheet' : e === 'html' || e === 'htm' ? 'panel' : CODE_EXT.has(e) ? 'code' : 'file' }
const fileRow = (f: LibFile): BoxRow => ({ id: `file-${f.item.type}-${f.item.id}`, group: 'Files', kind: f.item.type === 'canvas' || f.item.type === 'doc' ? 'doc' : f.item.type === 'preview' ? 'preview' : 'file', hint: f.item.type === 'canvas' ? 'Canvas' : 'File', ico: f.item.type === 'canvas' ? 'canvas' : fileIcon(f.item.title), label: displayName(f.item.title), sub: f.type ?? (f.item.type === 'canvas' ? 'Canvas' : 'File'), act: f.url ? { do: 'web', url: f.url } : { do: 'item', item: itemFor(f.item, f.botId) }, ...(f.url ? {} : { file: f.item }) })

export function boxModel(query: string, src: BoxSource): BoxModel {
  const q = query.trim()
  if (src.fileMode) { // "Open a file…": only files, newest first, narrowed by what is typed
    const results = src.files.filter((f) => !q || textScore(q, f.item.title) > 0).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12).map(fileRow)
    return { actions: [], computer: [], bookmarks: [], recent: [], results, all: results }
  }
  if (q.startsWith('>')) { // `>` lists app commands; what follows narrows them
    const t = q.slice(1).trim()
    const results = (src.commands ?? []).filter((c) => c.run !== 'preview').map((c) => ({ c, s: commandScore(t, c) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x): BoxRow => commandRow(x.c))
    return { actions: [], computer: [], bookmarks: [], recent: [], results, all: results }
  }
  if (!q) {
    const bookmarks = src.home.bookmarks.map((s, i) => siteRow(s, 'Bookmarks', i))
    const recent = src.home.recent.map((s, i) => siteRow(s, 'Recent', i))
    const actions = [...ACTIONS, ...(src.coding === false ? [] : [codeStarter()])]
    const computer = computerRows(src.computer, '', 6)
    return { actions, computer, bookmarks, recent, results: [], all: [...actions, ...computer, ...bookmarks, ...recent] }
  }
  const target = webTarget(q, src.engine)
  const top: BoxRow[] = target ? [{ id: 'go', group: 'Open', kind: 'page', hint: target.search ? 'Search' : 'Page', label: target.search ? `Search for “${q}”` : `Go to ${webLabel(target.url)}`, sub: target.search ? 'Web search' : target.url, url: target.search ? undefined : target.url, act: { do: 'web', url: target.url } }] : []
  const lq = q.toLowerCase()
  const pages = src.pages.filter((p) => `${p.title}\n${p.url}`.toLowerCase().includes(lq)).slice(0, 3)
    .map((p): BoxRow => ({ id: `page-${p.tabId}`, group: 'Pages open', kind: 'page', hint: 'Page', label: p.title || p.host, sub: p.driven ? `${p.host} · a Bot is driving` : p.host, url: p.url, act: { do: 'switch', id: p.tabId } }))
  const sites = src.sites.slice(0, 8).map((s, i) => siteRow(s, 'History', i)) // bookmarks are findable here too, under no heading of their own
  const files = src.files.map((f) => ({ f, s: textScore(q, f.item.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.f.updatedAt - a.f.updatedAt).slice(0, 4).map((x) => fileRow(x.f))
  const computer = computerRows(src.computer, q, 5)
  const results = [...top, ...files, ...pages, ...computer, ...sites]
  return { actions: [], computer: [], bookmarks: [], recent: [], results, all: results }
}

export type BoxMode = 'open' | 'beside' | 'background'
/** What a key or click does to the picked row: ⇧↵ opens it beside, ⌥↵ in the background. */
export const modeOf = (e: { shiftKey?: boolean; altKey?: boolean }): BoxMode => (e.shiftKey ? 'beside' : e.altKey ? 'background' : 'open')
/** Tab / ⇧Tab: the index of the first row of the next (or previous) group, wrapping. Focus stays in the field. */
export function groupJump(rows: { group: string }[], idx: number, dir: 1 | -1): number {
  if (!rows.length) return 0
  const starts = rows.flatMap((r, i) => (i === 0 || rows[i - 1]!.group !== r.group ? [i] : []))
  const cur = starts.filter((i) => i <= idx).length - 1
  return dir > 0 ? starts[(cur + 1) % starts.length]! : idx > starts[cur]! ? starts[cur]! : starts[(cur - 1 + starts.length) % starts.length]!
}


/** A section of the New tab page: `tiles` (favicon tiles), `grid` (cards, two columns), `previews` (Library thumbnails) or `list`. */
export interface TabSection { id: string; title: string; layout: 'tiles' | 'list' | 'recent' | 'sessions'; rows: BoxRow[]; /** The heading's link ("Show all"). */ more?: { label: string; act: BoxAct }; /** Another button in the heading, before that link ("Terminal"). */ also?: { label: string; act: BoxAct }; /** One quiet line shown in place of rows. */ empty?: string; /** Rows still loading: keep their place. */ wait?: boolean; /** A continuation of the section above: no heading of its own. */ noHead?: boolean; /** Rows held back behind "Show all". */ rest?: number }
export interface TabModel { sections: TabSection[]; all: BoxRow[] }
/** "3 h", "2 d": how long ago, short. */
export function ago(at: number, now: number): string {
  const m = Math.max(0, Math.floor((now - at) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m} m` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`
}
const SECTION_TITLE: Partial<Record<BoxRow['group'], [string, TabSection['layout']]>> = { Open: ['Go', 'list'], Files: ['Library', 'list'], 'Pages open': ['Open tabs', 'list'], Chats: ['Chats', 'list'], Sessions: ['Coding sessions', 'list'], Computer: ['Computer', 'list'], History: ['History', 'list'] }
/** Typed results lead with what Enter does, then what is the owner's own. */
const ORDER: BoxRow['group'][] = ['Open', 'Commands', 'Files', 'Pages open', 'Chats', 'Sessions', 'Computer', 'History']
/** The empty New tab's Library: the newest few. */
export const NTP_RECENT = 6
/** The rows a `/x` shortcut reaches, only for destinations that exist now (no coding, terminal or screen: no row). Empty means "not a command": the caller searches as usual. */
function slashShortcuts(q: string, src: BoxSource): BoxRow[] {
  return (slashMatch(q) ?? []).flatMap((e) => {
    const r = e.row === 'startcode' ? (src.coding ? codeRow() : undefined) : e.row === 'newterm' ? (src.terminal ? termRow() : undefined) : e.row === 'library' ? libRow() : src.computer?.screens[0] && screenRow(src.computer.screens[0])
    return r ? [{ ...r, group: 'Shortcuts' as const, alias: e.aliases.map((a) => `/${a}`).join(' ') }] : []
  })
}
/**
 * The New tab page (components/NewTabPage.tsx).
 * Empty, as Chrome's: the Bot's computer, then its coding sessions (status dots; Terminal and Show all in the heading), then what there is: Running now, Library (newest 6), Local servers. Groups with nothing in them are left out.
 * Typed `/`: the matching slash shortcuts alone (SLASH), when one applies. Otherwise typed: Go first, then Library, Open tabs, Chats, Coding sessions, Computer, History (bookmarks match there; the same rows as the Open box).
 */
/** New tab slash shortcuts: `/` + an alias (or the start of one) jumps to a row the page already offers. One table; row ids are the page's own. */
export const SLASH: { row: 'startcode' | 'newterm' | 'library' | 'computer'; aliases: string[] }[] = [
  { row: 'startcode', aliases: ['c', 'code', 'coding'] },
  { row: 'newterm', aliases: ['t', 'term', 'terminal'] },
  { row: 'library', aliases: ['l', 'lib', 'library'] },
  { row: 'computer', aliases: ['comp', 'computer'] },
]
/** The shortcut entries a typed `/x` matches: an exact alias first, then alias prefixes in table order. Null when it is not a command (no leading `/`, a further `/` as in a path, or nothing starts with it). */
export function slashMatch(q: string): typeof SLASH | null {
  const t = q.trim().toLowerCase()
  if (!t.startsWith('/') || t.indexOf('/', 1) > 0) return null
  const w = t.slice(1)
  const hit = SLASH.filter((e) => e.aliases.some((a) => a.startsWith(w)))
  if (!hit.length) return null
  return [...hit.filter((e) => e.aliases.includes(w)), ...hit.filter((e) => !e.aliases.includes(w))]
}
const libRow = (): BoxRow => ({ id: 'library', group: 'Shortcuts', kind: 'doc', hint: 'Library', label: 'Library', sub: 'Browse everything', act: { do: 'library' } })
export function tabModel(query: string, input: BoxSource, now = Date.now()): TabModel {
  const q = query.trim()
  const bot = input.botId
  const mine = <T extends { botId: string }>(xs: T[]): T[] => xs.filter((x) => x.botId === bot)
  // The main Bot's page is the owner's: the whole Library and everything open. Another Bot's shows only that Bot's things: no owner browsing (history, bookmarks, Chrome recents, owner web tabs) and no other Bots' files, tabs, chats or sessions. Go (address or search) stays so typing still works.
  const scoped: BoxSource = !bot ? input : { ...input, ...(input.own ? { pages: input.pages.filter((p) => p.kind === 'web' || p.botId === bot) } : { sites: [], home: { bookmarks: [], recent: [] }, pages: input.pages.filter((p) => p.kind === 'browser' && p.botId === bot) }), files: input.own ? input.files : mine(input.files), ...(input.own ? {} : { found: mine(input.found ?? []), tabs: mine(input.tabs ?? []), chats: mine(input.chats ?? []), codeSessions: mine(input.codeSessions ?? []) }), computer: input.computer && { screens: mine(input.computer.screens), sessions: mine(input.computer.sessions) } }
  // The empty New tab lists only running tasks: done, failed and stopped ones are history, found by typing (as Chrome's box finds history).
  const src: BoxSource = !scoped.computer || q ? scoped : { ...scoped, computer: { ...scoped.computer, sessions: scoped.computer.sessions.filter((x) => x.status === 'running') } }
  let sections: TabSection[]
  if (!q) {
    const here = (x: { botId: string; away?: boolean }) => !bot || x.botId === bot || !!(input.own && x.away) // the page is this Bot's own, the main Bot's too; typing reaches the rest
    const libRows = src.files.filter(here).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, NTP_RECENT).map((f) => ({ ...fileRow(f), label: docName(f.item.title), age: f.updatedAt ? ago(f.updatedAt, now) : '' }))
    const coding = (src.codeSessions ?? []).filter((x) => x.rank !== undefined && here(x))
    const ports = [...(src.servers ?? []).map(serverRow), ...(src.remote ?? []).map(remoteRow)]
    sections = [
      { id: 'computer', title: 'Computer', layout: 'tiles', noHead: true, rows: (src.computer?.screens ?? []).map(screenRow) },
      ...(coding.length || src.coding ? [{ id: 'coding', title: t('Coding sessions'), layout: 'sessions' as const, rows: coding.slice(0, NTP_CODING).map((x) => codingRow(x, now)), ...(src.terminal ? { also: { label: t('Terminal'), act: { do: 'terminal' as const } } } : {}), ...(src.coding ? { more: { label: coding.length ? t('Show all') : t('New session'), act: { do: 'compose' as const } } } : {}), ...(coding.length ? {} : { empty: t('Coding sessions you start show up here.') }) }] : []),
      { id: 'running', title: 'Running now', layout: 'list', rows: computerRows(src.computer && { ...src.computer, screens: [], sessions: src.computer.sessions.filter((x) => !coding.some((c) => c.id === x.id)) }, '', 6) },
      { id: 'library', title: t('Library'), layout: 'recent', rows: libRows, more: { label: t('Show all'), act: { do: 'library' } }, ...(!libRows.length && src.library === 'ready' ? { empty: t('Files, notes and pages you keep show up here.') } : {}), ...(!libRows.length && src.library === 'loading' ? { wait: true } : {}) },
      { id: 'servers', title: 'Local servers', layout: 'list', rows: src.allServers ? ports : ports.slice(0, 3), ...(!src.allServers && ports.length > 3 ? { rest: ports.length - 3 } : {}) },
    ]
  } else if (typedRemote(q, src.peers).length) {
    sections = [{ id: 'servers', title: `Forward port ${typedPort(q)}`, layout: 'list', rows: typedRemote(q, src.peers, src.remote).map(remoteRow) }]
  } else if (slashShortcuts(q, src).length) {
    const rows = slashShortcuts(q, src)
    sections = [{ id: 'shortcuts', title: 'Shortcuts', layout: 'list', rows }]
  } else {
    const rows = boxModel(q, src).results
    if (src.terminal && ['terminal', 'shell', 'console', 'command line'].some((w) => w.startsWith(q.toLowerCase()) || q.toLowerCase().startsWith(w))) { const i = rows.findIndex((r) => r.group === 'Computer'); rows.splice(i < 0 ? rows.length : i, 0, termRow()) }
    const has = (...xs: string[]) => xs.some((x) => x.toLowerCase().includes(q.toLowerCase()))
    if (!q.startsWith('>')) {
      const ids = new Set(rows.map((r) => r.id))
      const add = (r: BoxRow) => { if (!ids.has(r.id)) { ids.add(r.id); rows.push(r) } }
      ;(src.found ?? []).map(fileRow).forEach((r) => { if (rows.filter((x) => x.group === 'Files').length < 5) add(r) })
      ;(src.tabs ?? []).filter((x) => has(x.title)).slice(0, 4).forEach((x) => add({ id: `page-${x.tabId}`, group: 'Pages open', kind: 'preview', hint: 'Tab', label: x.title, sub: x.type, act: { do: 'switch', id: x.tabId } }))
      ;(src.chats ?? []).slice(0, 4).forEach((c, i) => add({ id: `chat-${i}-${c.botId}-${c.entryId ?? ''}`, group: 'Chats', kind: 'bot', hint: 'Chat', label: c.title, sub: c.sub, act: c.entryId ? { do: 'chat', botId: c.botId, entryId: c.entryId } : { do: 'bot', botId: c.botId } }))
      ;(src.codeSessions ?? []).filter((x) => has(x.title, x.repo ?? '')).slice(0, 4).forEach((x) => add(sessionRow(x)))
    }
    const grouped = rows.map((r): BoxRow => (r.id.startsWith('session-') ? { ...r, group: 'Sessions' } : r))
    const rank = (r: BoxRow) => { const i = ORDER.indexOf(r.group); return i < 0 ? ORDER.length : i }
    grouped.sort((a, b) => rank(a) - rank(b))
    sections = []
    for (const r of grouped) {
      const [title, layout] = SECTION_TITLE[r.group] ?? [r.group, 'list' as const]
      const last = sections.at(-1)
      if (last && last.title === title) last.rows.push(r)
      else sections.push({ id: title.toLowerCase().replace(/ /g, '-'), title, layout, rows: [r], ...(r.group === 'Open' ? { noHead: true } : {}) }) // what Enter does leads the list, with no heading, as Chrome's
    }
  }
  sections = sections.filter((x) => x.rows.length || x.empty || x.wait)
  return { sections, all: sections.flatMap((x) => x.rows) }
}
