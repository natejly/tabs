import type { IconName } from '../../../components/icons'
import type { CodeSession } from '@boathouse/protocol'

/** What the "+" of a coding session's panel can add: Browser, Side chat, Files, Diff, Terminal, Subagents, Pull request, Issue, Workflow run, Device. A surface that cannot open says why (it is listed with the reason). */
export interface PanelSurface { id: string; label: string; icon: IconName; /** Picks it while the "+" menu or the launcher has the keyboard. */ letter?: string; /** Lower sorts first. */ order: number; /** Why it cannot open now; null when it can. */ unavailable(c: SurfaceEnv): string | null; open(c: SurfaceEnv): void }
export interface SurfaceEnv { session: CodeSession; devMode: boolean; /** Running subagents of this session: Agent call id and label. */ agents: { id: string; label: string }[]; /** Kinds the Stage can draw (a later package registers its own). */ hasKind(kind: string): boolean; openView(view: string): void; openSub(id: string, label: string): void; openKind(kind: string, ref: string, title: string): void; /** A page beside the session: the dev server's when one runs, else a blank one. */ openBrowser(): void; /** The side chat there is, else the question that starts one. */ openSide(): void }

const list: PanelSurface[] = []
/** A later package (Issues, Workflows) calls this once at load; the same id replaces the placeholder below. */
export const registerPanelSurface = (s: PanelSurface): void => void (list.some((x) => x.id === s.id) ? (list[list.findIndex((x) => x.id === s.id)] = s) : list.push(s))
export const panelSurfaces = (): PanelSurface[] => [...list].sort((a, b) => a.order - b.order)
/** The "+" menu rows: the label, the reason it is greyed out, if any. */
export const surfaceRows = (env: SurfaceEnv): { id: string; label: string; icon: IconName; letter?: string; reason: string | null; open(): void }[] => panelSurfaces().map((s) => ({ id: s.id, label: s.label, icon: s.icon, letter: s.letter, reason: s.unavailable(env), open: () => s.open(env) }))

const noGit = (c: SurfaceEnv): string | null => (c.session.vcs === 'none' ? 'This folder is not a git repository' : null)
/** A session shows the Pull request view (header button and "+" row alike) when it has git, a branch and a forge. A session with no `ship` yet still qualifies: the view lists linked PRs and has a Link box. */
export const canPr = (s: Pick<CodeSession, 'vcs' | 'branch' | 'ship'>): boolean => s.vcs !== 'none' && !!s.branch && !s.ship?.noForge
/** Built from `canPr`, so the "+" row is open exactly when the header button shows. */
const prReason = (c: SurfaceEnv): string | null => (canPr(c.session) ? null : (noGit(c) ?? (c.session.ship?.noForge ? "This folder's origin has no pull requests" : 'This session has no branch yet')))
registerPanelSurface({ id: 'browser', label: 'Browser', icon: 'globe', letter: 'b', order: 0.5, unavailable: () => null, open: (c) => c.openBrowser() })
registerPanelSurface({ id: 'side', label: 'Side chat', icon: 'newchat', letter: 's', order: 0.6, unavailable: (c) => (c.session.sideOf ? 'This session is already a side chat' : null), open: (c) => c.openSide() })
registerPanelSurface({ id: 'files', letter: 'f', label: 'Files', icon: 'folder', order: 1, unavailable: () => null, open: (c) => c.openView('files') })
registerPanelSurface({ id: 'diff', letter: 'd', label: 'Diff', icon: 'filediff', order: 2, unavailable: noGit, open: (c) => c.openView('diff') })
registerPanelSurface({ id: 'guide', letter: 'g', label: 'Review guide', icon: 'file', order: 2.5, unavailable: noGit, open: (c) => c.openView('guide') })
registerPanelSurface({ id: 'terminal', letter: 't', label: 'Terminal', icon: 'terminal', order: 3, unavailable: () => null, open: (c) => c.openView('terminal') })
registerPanelSurface({ id: 'subagents', letter: 'a', label: 'Subagents', icon: 'chat', order: 4, unavailable: (c) => (c.agents.length ? null : 'No subagent is running in this session'), open: (c) => { const a = c.agents[0]; if (a) c.openSub(a.id, a.label) } })
registerPanelSurface({ id: 'pr', letter: 'p', label: 'Pull request', icon: 'branch', order: 5, unavailable: prReason, open: (c) => c.openView('pr') })
/** The cross-repo pages open from the same "+" (kind `pulls` / `issues`, ref `all`; both scoped coding by GP-1). */
const allPage = (id: string, label: string, kind: 'pulls' | 'issues', order: number, icon: IconName, letter: string): PanelSurface => ({ id, label, icon, letter, order, unavailable: (c) => (c.hasKind(kind) ? null : kind === 'pulls' ? 'Pull requests are not available in this build' : 'Issues are not available in this build'), open: (c) => c.openKind(kind, 'all', label) })
registerPanelSurface(allPage('pulls-all', 'Pull requests (all)', 'pulls', 6.5, 'branch', 'l'))
registerPanelSurface(allPage('issues-all', 'Issues (all)', 'issues', 6.6, 'file', 'u'))
// ponytail: placeholders until the Issues page (P79) and durable workflows (P82) merge; they re-register under these ids with a real tab.
registerPanelSurface({ id: 'issue', letter: 'i', label: 'Issue', icon: 'file', order: 6, unavailable: (c) => (c.hasKind('issue') ? null : 'Issues are not available in this build'), open: (c) => c.openKind('issue', c.session.id, `Issue · ${c.session.title}`) })
registerPanelSurface({ id: 'workflow', letter: 'w', label: 'Workflow run', icon: 'redo', order: 7, unavailable: (c) => (c.hasKind('workflow') ? null : 'Workflows are not available in this build'), open: (c) => c.openKind('workflow', c.session.id, `Workflow run · ${c.session.title}`) })
registerPanelSurface({ id: 'device', letter: 'm', label: 'Device', icon: 'laptop', order: 8, unavailable: (c) => (c.hasKind('device') ? null : 'The device panel is not available in this build'), open: (c) => c.openKind('device', 'sim', 'Simulator') })
