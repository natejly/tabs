/** Naming things in the Library: the checks and the "name (2)" step that New note, New folder and Rename share. */

const extOf = (n: string) => /\.[^./]+$/.exec(n)?.[0] ?? ''
/** Length of the part a rename selects first: the name without its extension, like Finder. */
export const stemLength = (name: string): number => name.length - extOf(name).length || name.length

/** Why this name will not do, or null. `isFile`: an extension-less answer keeps the old extension later, so only the shape is checked here. */
export function nameProblem(raw: string): string | null {
  const n = raw.trim()
  if (!n) return 'Enter a name.'
  if (/[\\/]/.test(n)) return 'A name cannot contain / or \\.'
  if (n === '.' || n === '..' || n.startsWith('.')) return 'A name cannot start with a dot.'
  if (n.length > 100) return 'Use 100 characters or fewer.'
  return null
}

/** `name` if no sibling has it (letter case ignored, like the file store), else "stem (2).ext", "stem (3).ext"... */
export function uniqueName(name: string, siblings: Iterable<string>): string {
  const taken = new Set([...siblings].map((s) => s.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  const ext = extOf(name), stem = name.slice(0, name.length - ext.length)
  for (let i = 2; ; i++) { const c = `${stem} (${i})${ext}`; if (!taken.has(c.toLowerCase())) return c }
}
