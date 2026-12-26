import type { Effort } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import type { AgentPatch } from '../api'
import { chatStep, chatStepPatch, CODE_PERMISSIONS, permissionOf, PERMISSION_STEPS, skipPatch, type CodeMode, type Autonomy, type PermissionStep } from '@boathouse/protocol'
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

/** Full access in one coding session: asked each time unless it is already the owner's default. */
export const CODE_SKIP_CONFIRM_COPY = 'Agents run any command and change any file without asking you, including deleting things and force pushes. Blocked actions stay blocked, and sending as you, payments and saved secrets still ask. This applies to this session only.'
/** Full access as the default for new sessions. */
export const CODE_FULL_DEFAULT_COPY = 'Every new coding session you start will run any command and change any file without asking you, including deleting things and force pushes. Blocked actions stay blocked, and sending as you, payments and saved secrets still ask. Sessions your Bots start are not changed.'

/** Why some entries cannot be picked: the Bot's own Skip overrides them all; a Bot-started session has no Full access of its own. */
export interface CodeModeLimits { botSkip?: boolean; botStarted?: boolean }
export const BOT_SKIP_WHY = "This Bot has Skip permissions on, so its sessions run in Full access. Change it in the Bot's chat."
export const BOT_STARTED_WHY = "A Bot started this session, so Full access follows that Bot's Skip permissions."

/** The one Permissions menu of a coding session, the same for every engine. */
export function codeModeEntries(mode: CodeMode, pick: (m: CodeMode) => void, limits: CodeModeLimits = {}): MenuEntry[] {
  return CODE_PERMISSIONS.map((p): MenuEntry => {
    const why = limits.botSkip && p.id !== 'skip' ? BOT_SKIP_WHY : limits.botStarted && !limits.botSkip && p.id === 'skip' ? BOT_STARTED_WHY : ''
    return { label: p.label, desc: why || p.desc, checked: permissionOf(mode) === p.id, ...(why ? { disabled: true } : {}), ...(p.id === 'skip' ? { icon: 'warn' as const } : {}), onSelect: () => pick(p.id) }
  })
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
