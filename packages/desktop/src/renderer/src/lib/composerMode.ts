import { chatStep, chatStepPatch, skipPatch, type Autonomy, type PermissionStep } from '@boathouse/protocol'

/** What the composer's mode chip shows: one of the three permission levels, or Skip permissions. Plan first is separate and combines with any of them. */
export type ComposerMode = PermissionStep | 'skip'

/** Chip labels. The level names match the menu; Settings keeps the longer PERMISSION_STEPS labels. */
export const MODE_LABEL: Record<ComposerMode, string> = { ask: 'Ask first', review: 'Auto', act: 'Act on its own', skip: 'Skip permissions' }

/** The three levels in menu order, with the menu copy. */
export const LEVEL_ITEMS: { id: PermissionStep; label: string; desc: string }[] = [
  { id: 'ask', label: 'Ask first', desc: 'Asks before every write or send' },
  { id: 'review', label: 'Auto (review, then act)', desc: 'A reviewer checks writes and sends' },
  { id: 'act', label: 'Act on its own', desc: 'Runs without asking, except sending as you, payments, force pushes and saved secrets' },
]
export const PLAN_DESC = 'Writes a plan for you to approve before acting'
export const SKIP_DESC = 'Never asks. Dangerous'
export const SKIP_CONFIRM_COPY = 'Skip permissions turns off every approval card in this chat. The Bot will write files, run commands and use your accounts without asking, and it can delete or overwrite things. Only sending as you, payments, force pushes and saved secrets still ask. Routines and background runs still ask. It resets when Boathouse restarts.'

/** The mode a Bot's chat is in: Skip when its flag is on, else its level (own override, else the global one). */
export const modeOf = (a: { autonomy?: Autonomy; skipPermissions?: boolean; autoMode?: boolean } | undefined, global: Autonomy): ComposerMode =>
  a?.skipPermissions ? 'skip' : chatStep(a, global)

/** The chip text: the mode, plus " · Plan" when Plan first is on. */
export const modeLabel = (mode: ComposerMode, plan: boolean): string => MODE_LABEL[mode] + (plan ? ' · Plan' : '')

/** Next level for the cycle shortcut: Ask -> Auto -> Act -> Ask. Never enters Skip; from Skip it drops back to Ask. */
export const nextMode = (mode: ComposerMode): PermissionStep => mode === 'ask' ? 'review' : mode === 'review' ? 'act' : 'ask'

/** Agent patch that sets a mode (the same storage as the Bot editor and Settings). */
export const modePatch = (mode: ComposerMode): ReturnType<typeof chatStepPatch> => mode === 'skip' ? skipPatch() : chatStepPatch(mode)

/** Mod+Shift+M cycles the level (composer only). Shift+Tab is left alone: it is focus navigation. */
export const isModeCycleKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
