/** The capabilities shown pre-checked when a Bot is created, grouped by `section` (the Core sections, then Apps). Plain keyword rules; the user reviews them before creating. Plugins folded into Core are always on, so they have no checkbox. */
export const TOOL_CHOICES: { id: string; label: string; section: string }[] = [
  { id: 'computer', label: 'Own computer and browser', section: 'Computers' },
  { id: 'mac', label: 'This Mac', section: 'Computers' },
  { id: 'code', label: 'Code mode', section: 'Code' },
  { id: 'python', label: 'Python', section: 'Code' },
  { id: 'selfimprove', label: 'Self-improvement', section: 'Self-improvement' },
  { id: 'google', label: 'Gmail and Calendar', section: 'Apps' },
  { id: 'meetings', label: 'Meetings', section: 'Apps' },
  { id: 'imessage', label: 'Messages', section: 'Apps' },
  { id: 'vault', label: 'Logins', section: 'Apps' },
]

/** Cards say "Default on" for these, and a blank new Bot is created from the checked set, so they start checked (still uncheckable). Google, meetings, Messages and Logins stay keyword-driven: defaulting them on would give every Bot outside-account access. */
const DEFAULT_ON = ['computer', 'mac', 'code', 'python', 'selfimprove']

const RULES: [RegExp, string[]][] = [
  [/\b(code|coding|bug|repo|git|pr|pull request|deploy|test|refactor|program)/i, ['code', 'computer', 'mac']],
  [/\b(e-?mail|inbox|gmail|calendar|schedul|meeting|invite|agenda)/i, ['google', 'meetings']],
  [/\b(meet|call|zoom|transcri)/i, ['meetings']],
  [/\b(browse|website|web ?site|shop|buy|order|book|form|sign ?in|log ?in)/i, ['computer', 'vault']],
  [/\b(text|imessage|sms|message)/i, ['imessage']],
  [/\b(my mac|on mac|finder|desktop app|shell|terminal)/i, ['mac']],
]

/** `text` is the name, description or instructions; `template` is a template's own plugin list. Only ids in TOOL_CHOICES come back. */
export function recommendTools(text: string, template: string[] = []): string[] {
  const out = new Set([...DEFAULT_ON, ...template])
  for (const [re, ids] of RULES) if (re.test(text)) for (const id of ids) out.add(id)
  return TOOL_CHOICES.map((c) => c.id).filter((id) => out.has(id))
}

/** The new Bot's plugin list: its server defaults, with the reviewed choices applied on top. */
export function applyToolChoices(defaults: string[], checked: string[]): string[] {
  const choice = new Set(TOOL_CHOICES.map((c) => c.id))
  return [...new Set([...defaults.filter((p) => !choice.has(p)), ...checked])]
}
