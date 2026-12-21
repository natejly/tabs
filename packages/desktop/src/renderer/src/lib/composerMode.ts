import type { Effort } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import type { AgentPatch } from '../api'
import { chatStep, chatStepPatch, PERMISSION_STEPS, skipPatch, type Autonomy, type PermissionStep } from '@boathouse/protocol'
import type { MenuEntry } from '../ui/Menu'

/** What the composer's mode chip shows: one of the three permission levels, or Skip permissions. Plan first is separate and combines with any of them. */
export type ComposerMode = PermissionStep | 'skip'

/** Chip labels (Auto is the short form of the menu's "Auto (review, then act)"). */
export const MODE_LABEL: Record<ComposerMode, string> = { ask: 'Ask first', review: 'Auto', act: 'Act on its own', skip: 'Skip permissions' }

/** The three levels in menu order, with the menu copy. */
export const LEVEL_ITEMS: { id: PermissionStep; label: string; desc: string }[] = [
  { id: 'ask', label: PERMISSION_STEPS[0].label, desc: 'Asks before every write or send' },
  { id: 'review', label: PERMISSION_STEPS[1].label, desc: 'A reviewer checks writes and sends' },
  { id: 'act', label: PERMISSION_STEPS[2].label, desc: 'Runs without asking, except sending as you, payments, force pushes and saved secrets' },
]
export const PLAN_DESC = 'Writes a plan for you to approve before acting'
export const SKIP_DESC = 'Never asks. Dangerous'
export const SKIP_CONFIRM_COPY = 'Skip permissions turns off every approval card in this chat. The Bot will write files, run commands and use your accounts without asking, and it can delete or overwrite things. It approves force pushes and hard resets too. GitHub actions are allowed. Only sending as you, payments and saved secrets still ask. This also covers routines, heartbeats, tasks and Bot-to-Bot work, and pages in the Bot\'s browser can use your camera, microphone and location. It stays on until you turn it off.'

/** The mode a Bot's chat is in: Skip when its flag is on, else its level (own override, else the global one). */
export const modeOf = (a: { autonomy?: Autonomy; skipPermissions?: boolean; autoMode?: boolean } | undefined, global: Autonomy): ComposerMode =>
  a?.skipPermissions ? 'skip' : chatStep(a, global)

/** The chip text: the mode, plus " · Plan" when Plan first is on. */
export const modeLabel = (mode: ComposerMode, plan: boolean): string => MODE_LABEL[mode] + (plan ? ' · Plan' : '')

/** Next level for the cycle shortcut: Ask -> Auto -> Act -> Ask. Never enters Skip; from Skip it drops back to Ask. */
export const nextMode = (mode: ComposerMode): PermissionStep => mode === 'ask' ? 'review' : mode === 'review' ? 'act' : 'ask'

/** Agent patch that sets a mode (the same storage as the Bot editor and Settings). */
export const modePatch = (mode: ComposerMode): ReturnType<typeof chatStepPatch> => mode === 'skip' ? skipPatch() : chatStepPatch(mode)

/** Mod+Shift+M cycles the level (composer only). Shift+Tab is left alone on purpose (focus navigation; pinned by harden-4-permissions-settings). */
export const isModeCycleKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** Skip permissions in a coding session: this session only, owner only, asked every time, never remembered. Sends as you, payments and saved secrets still ask. */
export const CODE_SKIP_CONFIRM_COPY = 'Skip permissions turns off the approval cards in this coding session. The agent will write files and run commands without asking, and it can delete or overwrite things in the project. It approves force pushes and hard resets too. GitHub actions are allowed. Only sending as you, payments and saved secrets still ask. It applies to this session only.'

/** The menu both coding mode chips show: the three levels, then Skip permissions (`withSkip` false where it cannot apply). */
export function codeModeEntries(mode: ComposerMode, pick: (m: ComposerMode) => void, withSkip = true): MenuEntry[] {
  return [
    ...LEVEL_ITEMS.map((l): MenuEntry => ({ label: l.label, desc: l.desc, checked: mode === l.id, onSelect: () => pick(l.id) })),
    ...(withSkip ? ['sep' as const, { label: MODE_LABEL.skip, desc: SKIP_DESC, icon: 'warn' as const, danger: true, checked: mode === 'skip', onSelect: () => pick('skip') }] : []),
  ]
}

/** PATCH a Bot with the change showing at once: the fields apply locally first, the server's list reconciles, a failure puts the old values back and rethrows. */
export async function updateAgentOptimistic(
  agent: Partial<Agent> | undefined,
  id: string,
  patch: AgentPatch,
  io: { patchAgent(id: string, p: Partial<Agent>): void; update(id: string, p: AgentPatch): Promise<unknown>; refresh(): Promise<void> },
): Promise<void> {
  const prev: Record<string, unknown> = {}
  for (const k of Object.keys(patch)) prev[k] = (agent as Record<string, unknown> | undefined)?.[k]
  io.patchAgent(id, patch as Partial<Agent>)
  try { await io.update(id, patch); await io.refresh() } catch (e) { io.patchAgent(id, prev as Partial<Agent>); throw e }
}

/** Ctrl+Shift+, and Ctrl+Shift+. step the reasoning effort down and up (T3's keys; Ctrl on every platform, so ⌘ keeps its meaning). */
export const effortStepKey = (e: { code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): -1 | 0 | 1 =>
  !e.shiftKey || !e.ctrlKey || e.metaKey || e.altKey ? 0 : e.code === 'Comma' ? -1 : e.code === 'Period' ? 1 : 0
/** The level one step from `cur`, clamped at the ends. */
export const stepLevel = (levels: readonly Effort[], cur: Effort, dir: -1 | 1): Effort => levels[Math.min(levels.length - 1, Math.max(0, levels.indexOf(cur) + dir))] ?? cur
