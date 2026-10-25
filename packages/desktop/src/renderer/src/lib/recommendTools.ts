/** The tools shown pre-checked when a Bot is created. Plain keyword rules; the user reviews them before creating. */
export const TOOL_CHOICES: { id: string; label: string }[] = [
  { id: 'web', label: 'Web search' },
  { id: 'memory', label: 'Memory' },
  { id: 'files', label: 'Files' },
  { id: 'computer', label: 'Own computer and browser' },
  { id: 'mac', label: 'This Mac' },
  { id: 'code', label: 'Code' },
  { id: 'google', label: 'Gmail and Calendar' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'imessage', label: 'Messages' },
  { id: 'canvas', label: 'Pages' },
  { id: 'routines', label: 'Routines' },
  { id: 'vault', label: 'Logins' },
]

const BASE = ['web', 'memory', 'files']
const RULES: [RegExp, string[]][] = [
  [/\b(code|coding|bug|repo|git|pr|pull request|deploy|test|refactor|program)/i, ['code', 'computer', 'mac']],
  [/\b(e-?mail|inbox|gmail|calendar|schedul|meeting|invite|agenda)/i, ['google', 'meetings', 'routines']],
  [/\b(meet|call|zoom|transcri)/i, ['meetings']],
  [/\b(browse|website|web ?site|shop|buy|order|book|form|sign ?in|log ?in)/i, ['computer', 'vault']],
  [/\b(text|imessage|sms|message)/i, ['imessage']],
  [/\b(report|doc|page|dashboard|write ?up|summary|research)/i, ['canvas']],
  [/\b(daily|weekly|every|remind|morning|digest|monitor|watch)/i, ['routines']],
  [/\b(my mac|on mac|finder|desktop app|shell|terminal)/i, ['mac']],
]

/** `text` is the name, description or instructions; `template` is a template's own plugin list. Only ids in TOOL_CHOICES come back. */
export function recommendTools(text: string, template: string[] = []): string[] {
  const out = new Set([...BASE, ...template])
  for (const [re, ids] of RULES) if (re.test(text)) for (const id of ids) out.add(id)
  return TOOL_CHOICES.map((c) => c.id).filter((id) => out.has(id))
}

/** The new Bot's plugin list: its server defaults, with the reviewed choices applied on top. */
export function applyToolChoices(defaults: string[], checked: string[]): string[] {
  const choice = new Set(TOOL_CHOICES.map((c) => c.id))
  return [...new Set([...defaults.filter((p) => !choice.has(p)), ...checked])]
}
