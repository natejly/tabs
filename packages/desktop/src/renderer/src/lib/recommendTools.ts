/** The capabilities shown, all checked, when a Bot is created, grouped by `section` (the Core sections, then Apps); the user reviews them before creating. Plugins folded into Core (including Code mode) are always on, so they have no checkbox. */
export const TOOL_CHOICES: { id: string; label: string; section: string }[] = [
  { id: 'computer', label: 'Own computer and browser', section: 'Computers' },
  { id: 'mac', label: 'Computers (terminal and files)', section: 'Computers' },
  { id: 'python', label: 'Python', section: 'Code' },
  { id: 'selfimprove', label: 'Self-improvement', section: 'Self-improvement' },
  { id: 'google', label: 'Gmail and Calendar', section: 'Apps' },
  { id: 'meetings', label: 'Meetings', section: 'Apps' },
  { id: 'imessage', label: 'Messages', section: 'Apps' },
  { id: 'vault', label: 'Logins', section: 'Apps' },
]

/** A new Bot gets everything, so every choice starts checked; the owner unchecks what this Bot should not have. */
export const ALL_TOOLS: string[] = TOOL_CHOICES.map((c) => c.id)

/** The new Bot's plugin list: its server defaults, with the reviewed choices applied on top. */
export function applyToolChoices(defaults: string[], checked: string[]): string[] {
  const choice = new Set(TOOL_CHOICES.map((c) => c.id))
  return [...new Set([...defaults.filter((p) => !choice.has(p)), ...checked])]
}
