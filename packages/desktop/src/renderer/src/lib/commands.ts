import { emit } from './bus'
import { forPlatform } from '../../../shared/platformWords'
import { pluginCommands } from './pluginCommands'
import type { PanelName as PaneTab } from './stage'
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
  /** `/btw <text>`: send a side note. Mid-turn the server steers it into the running turn (or answers it in a side turn); idle, it is an ordinary message. */
  aside(text: string): Promise<void> | void
  /** `/plan [text]`: turn plan mode on, then send `text` (if any) as the message. */
  plan(text: string): Promise<void> | void
  notify(msg: string): void
  /** The Bot whose chat the command was typed in. */
  agentId: string
}
/** Mod+Shift+P toggles Plan (composer only). */
export const isPlanKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
export interface Command {
  name: string
  aliases?: string[]
  args?: string
  description: string
  advancedOnly?: boolean
  /** Offered only while this holds for the owner's settings (a feature behind a switch). Unset = always. */
  when?(settings: { plugins?: Record<string, unknown> }): boolean
  run(args: string, env: CommandEnv): Promise<void> | void
  /** Typeahead for what follows `/name `: a known set (a select, never free text). Read synchronously on every keystroke. */
  complete?(typed: string): { value: string; label: string }[]
  /** Called when the owner starts typing this command's argument, so `complete` has its data. */
  prepare?(): Promise<void>
}

const pane = (name: string, tab: PaneTab, description: string): Command => ({ name, description, run: (_, e) => e.openPane(tab) })

export const COMMANDS: Command[] = [
  { name: 'clear', aliases: ['fresh', 'new'], description: 'Start fresh: a new topic with a clean slate', run: (_, e) => e.newChat() },
  { name: 'stop', aliases: ['cancel'], description: "Stop the Bot's current work", run: async (_, e) => { await e.stop() } },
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
  { ...pane('screen', 'Computer', "Show this Bot's screen"), aliases: ['computer'] }, // the Bot's screen is the one way in; the pane opens on it
  pane('context', 'Context', "Show what is in this chat's prompt"),
  { name: 'edit', description: "Edit this Bot", advancedOnly: true, run: (_, e) => e.edit() },
  {
    name: 'model', args: '<model|default>', description: "Set this chat's model",
    async run(a, e) {
      const v = a.trim()
      if (!v) throw new Error('Usage: /model <model|default>')
      if (v === 'default') { await e.setModel(''); return e.notify('Model: default') }
      const m = pickModel(await e.models(), v)
      if (!m) throw new Error('Unknown model. Type /model and pick one from the list.')
      await e.setModel(m.id); e.notify(`Model: ${m.label}`)
    },
  },
  { name: 'guide', description: 'Open the guide', run: (_, e) => e.openGuide() },
  { name: 'meeting', args: '[title|stop]', description: 'Record a meeting and take notes', run: (a, e) => e.meeting(a) },
  { name: 'plan', args: '[text]', description: 'Plan first: the Bot explores and asks, then proposes a plan to approve', run: (a, e) => e.plan(a.trim()) },
  {
    name: 'btw', args: '<text>', description: 'Add a side note without derailing the current work',
    async run(a, e) {
      if (!a.trim()) throw new Error('Usage: /btw <text>')
      await e.aside(a.trim())
    },
  },
  { name: 'dev', description: forPlatform('Toggle Dev mode (⌘⌥⇧D)'), run: () => emit('toggle-dev') },
  { name: 'help', description: 'List commands', run: (_, e) => e.showHelp() },
  ...pluginCommands,
]

/** "/name args" at the start of the message, else null (so "/usr/bin" or mid-text slashes stay plain text). */
export function parseCommand(text: string): { name: string; args: string } | null {
  const m = /^\/([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$/.exec(text)
  return m ? { name: m[1]!.toLowerCase(), args: m[2] ?? '' } : null
}

const offered = (c: Command, advanced: boolean, settings: { plugins?: Record<string, unknown> }): boolean => (advanced || !c.advancedOnly) && (!c.when || c.when(settings))

export const findCommand = (name: string, advanced: boolean, settings: { plugins?: Record<string, unknown> } = {}): Command | undefined =>
  COMMANDS.find((c) => offered(c, advanced, settings) && (c.name === name || c.aliases?.includes(name)))

/** Popup list for the text typed after "/" (names and aliases, prefix match). */
export const matchCommands = (prefix: string, advanced: boolean, settings: { plugins?: Record<string, unknown> } = {}): Command[] => {
  const p = prefix.toLowerCase()
  return COMMANDS.filter((c) => offered(c, advanced, settings) && (c.name.startsWith(p) || c.aliases?.some((a) => a.startsWith(p))))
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
  if (s.transcriberReady === false) return { kind: 'hint', text: s.hint || 'Set up transcription on the Meetings page' }
  return { kind: 'start', title: a }
}
