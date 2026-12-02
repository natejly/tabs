import type { Presentation } from '@boathouse/protocol'
import type { ToolDef } from '../../tools/types.js'

// ponytail: small table on the first word; anything chained, piped or unknown gets no summary rather than a misleading one.
const TABLE: [RegExp, string][] = [
  [/^rm\s/, 'Deletes files'],
  [/^git\s+push\b.*(\s-f\b|\s--force|\s\+\S)/, 'Force-pushes (overwrites remote history)'],
  [/^git\s+push\b/, 'Pushes commits'],
  [/^npm\s+(install|i|add)\b|^pnpm\s+(install|i|add)\b|^yarn\s+add\b/, 'Installs packages'],
  [/^mkdir\b/, 'Creates a folder'],
]

export function describeCommand(command: string): string | undefined {
  const c = command.trim()
  if (/\b(curl|wget)\b[^|;&\n]*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(c)) return 'Downloads a script and runs it'
  if (/[;&|\n`]|\$\(/.test(c)) return undefined
  return TABLE.find(([re]) => re.test(c))?.[1]
}

/** Approval card for a shell command: the command verbatim, where it runs, and a one-liner only when obvious. */
export const presentShell = (title: string): NonNullable<ToolDef['present']> => async (_ctx, i): Promise<Presentation> => {
  const command = String(i.command ?? '')
  const fields = [{ label: 'Command', value: command }]
  if (typeof i.cwd === 'string' && i.cwd) fields.push({ label: 'Working directory', value: i.cwd })
  const summary = describeCommand(command)
  return { title, ...(summary ? { summary } : {}), fields }
}
