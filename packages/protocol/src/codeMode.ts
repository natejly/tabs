import type { PermissionStep } from './index.js'

/** A coding session's permission mode: the chat's three levels, Auto-accept edits (`edits`), and Full access (`skip`: only the owner turns it on; sends as you, payments and saved secrets still ask). */
export type CodeMode = PermissionStep | 'edits' | 'skip'
export const CODE_MODES = ['ask', 'edits', 'review', 'act', 'skip'] as const satisfies readonly CodeMode[]

/** What the owner reads, in menu order: the one set of names for every engine. `act` (a trusted project, an old record) reads as Auto. */
export const CODE_PERMISSIONS = [
  { id: 'ask', label: 'Supervised', desc: 'Asks before changing a file or running a command. Some read-only ones just run.' },
  { id: 'edits', label: 'Auto-accept edits', desc: 'Edits project files without asking. Commands, and files like .env or package.json, still ask.' },
  { id: 'review', label: 'Auto', desc: 'A reviewer checks each risky step and asks you when unsure.' },
  { id: 'skip', label: 'Full access', desc: 'Runs any command and changes any file without asking. Sends as you, payments and saved secrets still ask.' },
] as const satisfies readonly { id: CodeMode; label: string; desc: string }[]
/** Why a workflow's session has no Full access: its steps run with nobody watching. */
export const CODE_WORKFLOW_WHY = 'A workflow runs this session, so it cannot have Full access.'
export type CodePermissionId = (typeof CODE_PERMISSIONS)[number]['id']
/** What the owner may set as the default for new sessions. */
export const CODE_DEFAULT_MODES = ['ask', 'edits', 'review', 'skip'] as const satisfies readonly CodePermissionId[]
export const permissionOf = (m: CodeMode): CodePermissionId => (m === 'act' ? 'review' : m)
export const permissionLabel = (m: CodeMode): string => CODE_PERMISSIONS.find((p) => p.id === permissionOf(m))!.label

/** The permission level a mode runs at: Skip rides on Act on its own (the gate's floors are what stay). */
export const stepOfMode = (m: CodeMode): PermissionStep => (m === 'skip' ? 'act' : m === 'edits' ? 'ask' : m)

/**
 * The mode an owner-started session gets. An explicit pick always wins; with none, a trusted repo starts at Act on its own and any other repo keeps the
 * old behaviour (`undefined` = the session follows its Bot and the global level). An engine that decides for itself (`decides`) never carries a mode.
 */
export const startModeFor = (asked: CodeMode | undefined, repo: { trusted?: boolean } | undefined, decides: boolean): CodeMode | undefined =>
  decides ? undefined : asked ?? (repo?.trusted ? 'act' : undefined)

/** The mode a NEW session takes from an old one (/clear, fork, continue): Skip is never carried over, it needs its own confirm, so it drops to Act. */
export const carriedMode = (m: CodeMode | undefined): CodeMode | undefined => (m === 'skip' ? 'act' : m)

/** The mode the start box shows before the owner picks one: a trusted repo defaults to Act on its own, else the remembered or global level. */
export const defaultCodeMode = (repo: { trusted?: boolean } | undefined, fallback: CodeMode): CodeMode => (repo?.trusted ? 'act' : fallback)

/** Skip needs a confirmation every time it is turned on; Act on its own only when moving up to it (and not from Skip, which already runs at Act). */
export const modeNeedsConfirm = (from: CodeMode, to: CodeMode): boolean => to !== from && (to === 'skip' || (to === 'act' && stepOfMode(from) !== 'act'))
