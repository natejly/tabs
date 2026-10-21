import { DEFAULT_MODEL, REVIEWER_MODEL } from '@grokbot/protocol'

export type PaneTab = 'Details' | 'Context' | 'Library' | 'Computer'
/** What a command may do; Composer/Chat supply the real implementations. */
export interface CommandEnv {
  newChat(): void
  stop(): Promise<unknown>
  remember(text: string, shared?: boolean): Promise<unknown>
  openPane(tab: PaneTab): void
  edit(): void
  setModel(model: string): Promise<unknown>
  showHelp(): void
  notify(msg: string): void
}
export interface Command {
  name: string
  aliases?: string[]
  args?: string
  description: string
  advancedOnly?: boolean
  run(args: string, env: CommandEnv): Promise<void> | void
}

export const MODELS = [DEFAULT_MODEL, 'claude-opus-5-5', REVIEWER_MODEL]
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
  pane('memory', 'Details', 'Show memory'),
  pane('context', 'Context', 'Show instructions and files'),
  pane('library', 'Library', "Show this Bot's canvases"),
  pane('computer', 'Computer', "Show the Bot's computer"),
  { name: 'edit', description: "Edit this Bot", run: (_, e) => e.edit() },
  {
    name: 'model', args: '<name|default>', description: "Set this Bot's model", advancedOnly: true,
    async run(a, e) {
      const m = a.trim() === 'default' ? '' : a.trim()
      if (a.trim() && m && !MODELS.includes(m)) throw new Error(`Unknown model. Try: ${MODELS.join(', ')}, default`)
      if (!a.trim()) throw new Error('Usage: /model <name|default>')
      await e.setModel(m); e.notify(m ? `Model: ${m}` : 'Model: default')
    },
  },
  { name: 'help', description: 'List commands', run: (_, e) => e.showHelp() },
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
