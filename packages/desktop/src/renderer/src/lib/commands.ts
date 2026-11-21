import { emit } from './bus'
import { pluginCommands } from './pluginCommands'
import type { PaneTab } from './paneTabs'
export type { PaneTab }
/** What a command may do; Composer/Chat supply the real implementations. */
export interface CommandEnv {
  newChat(): void
  stop(): Promise<unknown>
  remember(text: string, shared?: boolean): Promise<unknown>
  openPane(tab: PaneTab): void
  edit(): void
  setModel(model: string): Promise<unknown>
  /** Selectable models (full '<provider>:<id>'), from the server's provider list. */
  models(): Promise<{ id: string; label: string }[]>
  showHelp(): void
  openGuide(): void
  /** `/meeting` arguments; the UI decides (start dialog, stop, show page, hint). */
  meeting(args: string): Promise<void> | void
  /** `/code` arguments; the UI decides (open the panel, stop, hint). */
  code(args: string): Promise<void> | void
  toggleTalk(): void
  /** `/plan [text]`: turn plan mode on, then send `text` (if any) as the message. */
  plan(text: string): Promise<void> | void
  /** `/skip`: turn Skip permissions on (asks to confirm first, like the Shift+Tab cycle). */
  skip(): Promise<void> | void
  /** `/auto`: turn Auto mode on (a classifier allows, asks or denies each gated call). */
  auto(): Promise<void> | void
  notify(msg: string): void
  /** The Bot whose chat the command was typed in. */
  agentId: string
}
/** The Skip confirm dialog; names the four floors the gate still asks for (P14). */
export const SKIP_COPY = 'The Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets. Routines and background runs still ask.'

/** Per-chat composer mode. Shift+Tab / Mod+Shift+M in the composer cycles Auto -> Plan -> Skip permissions -> Normal -> Auto. Both the cycle and /skip ask to confirm before turning Skip on. */
export type ComposerMode = 'normal' | 'auto' | 'plan' | 'skip'
export const composerMode = (a?: { planMode?: boolean; skipPermissions?: boolean; autoMode?: boolean }): ComposerMode => (a?.planMode ? 'plan' : a?.skipPermissions ? 'skip' : a?.autoMode ? 'auto' : 'normal')
export const nextComposerMode = (m: ComposerMode): ComposerMode => (m === 'auto' ? 'plan' : m === 'plan' ? 'skip' : m === 'skip' ? 'normal' : 'auto')
/** Plain Shift+Tab or Mod+Shift+M cycles the mode. Only wired on the composer textarea, so Shift+Tab elsewhere is normal reverse focus. */
export const isModeCycleKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && (e.key === 'Tab' ? !e.metaKey && !e.ctrlKey : e.key.toLowerCase() === 'm' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey))
export const modePatch = (m: ComposerMode): { planMode: boolean; skipPermissions: boolean; autoMode: boolean } => ({ planMode: m === 'plan', skipPermissions: m === 'skip', autoMode: m === 'auto' })
export const MODE_LABEL: Record<ComposerMode, string> = { normal: 'Ask', auto: 'Auto', plan: 'Plan', skip: 'Skip permissions' }
const POSTURE = { high: 'Act on its own, asks before risky things', balanced: 'A reviewer checks writes and sends', careful: 'Asks before every write', custom: 'Set by hand' } as const
/** Composer mode label + tooltip. Normal reads "Ask": the Bot asks per the Autonomy setting, unlike Plan/Skip. */
export function modeLabel(mode: ComposerMode, autonomy: keyof typeof POSTURE, mac: boolean): { text: string; title: string } {
  const text = MODE_LABEL[mode]
  const cycle = `Shift+Tab or ${mac ? '⌘⇧M' : 'Ctrl+Shift+M'} cycles Auto, Plan, Skip permissions, Normal`
  return { text, title: mode === 'normal' ? `${text} · Autonomy: ${POSTURE[autonomy]}. ${cycle}` : cycle }
}
export interface Command {
  name: string
  aliases?: string[]
  args?: string
  description: string
  advancedOnly?: boolean
  run(args: string, env: CommandEnv): Promise<void> | void
  /** Typeahead for what follows `/name `: a known set (a select, never free text). Read synchronously on every keystroke. */
  complete?(typed: string): { value: string; label: string }[]
  /** Called when the owner starts typing this command's argument, so `complete` has its data. */
  prepare?(): Promise<void>
}

const pane = (name: string, tab: PaneTab, description: string): Command => ({ name, description, run: (_, e) => e.openPane(tab) })

export const COMMANDS: Command[] = [
  { name: 'clear', aliases: ['new'], description: 'Start a new chat', run: (_, e) => e.newChat() },
  { name: 'stop', description: "Stop the Bot's current work", run: async (_, e) => { await e.stop() } },
  {
    name: 'remember', args: '<text>', description: 'Save a memory without a model turn',
    async run(a, e) {
      if (!a.trim()) throw new Error('Usage: /remember <text>')
      await e.remember(a.trim()); e.notify('Remembered')
    },
  },
  {
    name: 'remember-all', args: '<text>', description: 'Tell every Bot something about you, without a model turn',
    async run(a, e) {
      if (!a.trim()) throw new Error('Usage: /remember-all <text>')
      await e.remember(a.trim(), true); e.notify('Remembered for all Bots')
    },
  },
  { name: 'memory', description: 'Show what Bots remember', run: () => emit('navigate', 'settings:memory') },
  pane('knowledge', 'Library', 'Show instructions and files'),
  pane('library', 'Library', "Show this Bot's files"),
  { ...pane('computer', 'Computer', "Show the Bot's computer"), advancedOnly: true },
  pane('context', 'Context', "Show what is in this chat's prompt"),
  { name: 'edit', description: "Edit this Bot", advancedOnly: true, run: (_, e) => e.edit() },
  {
    name: 'model', args: '<model|default>', description: "Set this Bot's model",
    async run(a, e) {
      const v = a.trim()
      if (!v) throw new Error('Usage: /model <model|default>')
      if (v === 'default') { await e.setModel(''); return e.notify('Model: default') }
      const m = pickModel(await e.models(), v)
      if (!m) throw new Error('Unknown model. Type /model and pick one from the list.')
      await e.setModel(m.id); e.notify(`Model: ${m.label}`)
    },
  },
  { name: 'talk', description: 'Start or end a hands-free voice conversation', run: (_, e) => e.toggleTalk() },
  { name: 'guide', description: 'Open the guide', run: (_, e) => e.openGuide() },
  { name: 'meeting', args: '[title|stop]', description: 'Record a meeting and take notes', run: (a, e) => e.meeting(a) },
  { name: 'code', description: 'Open Coding', advancedOnly: true, run: (a, e) => e.code(a) },
  { name: 'plan', args: '[text]', description: 'Plan first: the Bot explores and asks, then proposes a plan to approve', run: (a, e) => e.plan(a.trim()) },
  { name: 'skip', description: 'Skip permissions in this chat (asks to confirm)', run: (_, e) => e.skip() },
  { name: 'auto', description: 'Auto mode: a safety check allows, asks or blocks each action', run: (_, e) => e.auto() },
  { name: 'dev', description: 'Toggle Dev mode (⌘⇧T)', run: () => emit('toggle-dev') },
  { name: 'help', description: 'List commands', run: (_, e) => e.showHelp() },
  ...pluginCommands,
]

/** "/name args" at the start of the message, else null (so "/usr/bin" or mid-text slashes stay plain text). */
export function parseCommand(text: string): { name: string; args: string } | null {
  const m = /^\/([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$/.exec(text)
  return m ? { name: m[1]!.toLowerCase(), args: m[2] ?? '' } : null
}

export const findCommand = (name: string, advanced: boolean): Command | undefined =>
  COMMANDS.find((c) => (advanced || !c.advancedOnly) && (c.name === name || c.aliases?.includes(name)))

/** Popup list for the text typed after "/" (names and aliases, prefix match). */
export const matchCommands = (prefix: string, advanced: boolean): Command[] => {
  const p = prefix.toLowerCase()
  return COMMANDS.filter((c) => (advanced || !c.advancedOnly) && (c.name.startsWith(p) || c.aliases?.some((a) => a.startsWith(p))))
}

/** Models matching what was typed after "/model " (id or label substring); 'default' is always offered. */
export const modelChoices = (models: { id: string; label: string }[], typed: string): { id: string; label: string }[] => {
  const t = typed.trim().toLowerCase()
  return [{ id: 'default', label: 'Use the default model' }, ...models].filter((m) => !t || m.id.toLowerCase().includes(t) || m.label.toLowerCase().includes(t))
}
/** Exact pick: the full id, or a label / bare id that matches exactly one model. */
export const pickModel = (models: { id: string; label: string }[], v: string): { id: string; label: string } | undefined => {
  const t = v.toLowerCase()
  const exact = models.filter((m) => m.id.toLowerCase() === t)
  if (exact.length) return exact[0]
  const hits = models.filter((m) => m.label.toLowerCase() === t || m.id.slice(m.id.indexOf(':') + 1).toLowerCase() === t)
  return hits.length === 1 ? hits[0] : undefined
}

export type MeetingAction = { kind: 'start'; title: string } | { kind: 'stop' } | { kind: 'show' } | { kind: 'hint'; text: string }
/** `/meeting [title|stop]`: what to do given whether a meeting is recording and whether the server can transcribe (null = unknown, try anyway). */
export function meetingCommand(args: string, s: { recording: boolean; transcriberReady: boolean | null; hint?: string }): MeetingAction {
  const a = args.trim()
  if (a.toLowerCase() === 'stop') return s.recording ? { kind: 'stop' } : { kind: 'hint', text: 'No meeting is recording' }
  if (s.recording) return { kind: 'show' }
  if (s.transcriberReady === false) return { kind: 'hint', text: s.hint || 'Set up transcription in Settings (Voice)' }
  return { kind: 'start', title: a }
}
