import type { PermissionStep } from './index.js'

/** What a coding session's mode chip offers: the chat's three levels, plus Skip permissions (the owner's own session only; GitHub actions are allowed; only sends as you, payments and saved secrets still ask). */
export type CodeMode = PermissionStep | 'skip'
export const CODE_MODES = ['ask', 'review', 'act', 'skip'] as const satisfies readonly CodeMode[]

/** The permission level a mode runs at: Skip rides on Act on its own (the gate's floors are what stay). */
export const stepOfMode = (m: CodeMode): PermissionStep => (m === 'skip' ? 'act' : m)

/**
 * The mode an owner-started session gets. An explicit pick always wins; with none, a trusted repo starts at Act on its own and any other repo keeps the
 * old behaviour (`undefined` = the session follows its Bot and the global level). An engine that decides for itself (`decides`) never carries a mode.
 */
export const startModeFor = (asked: CodeMode | undefined, repo: { trusted?: boolean } | undefined, decides: boolean): CodeMode | undefined =>
  decides ? undefined : asked ?? (repo?.trusted ? 'act' : undefined)

/** The mode a NEW session takes from an old one (/clear, fork, continue): Skip is never carried over, it needs its own confirm, so it drops to Act. */
export const carriedMode = (m: CodeMode | undefined): CodeMode | undefined => (m === 'skip' ? 'act' : m)

/** The mode the start box shows before the owner picks one: a trusted repo defaults to Act on its own, else the remembered or global level. */
export const defaultCodeMode = (repo: { trusted?: boolean } | undefined, fallback: PermissionStep): CodeMode => (repo?.trusted ? 'act' : fallback)

/** Skip needs a confirmation every time it is turned on; Act on its own only when moving up to it (and not from Skip, which already runs at Act). */
export const modeNeedsConfirm = (from: CodeMode, to: CodeMode): boolean => to !== from && (to === 'skip' || (to === 'act' && stepOfMode(from) !== 'act'))
