/** Rename keeps the extension when the typed name has none of its own; '' or a slash is rejected (null). */
export function renameKeepingExt(oldName: string, typed: string): string | null {
  const t = typed.trim()
  if (!t || /[\\/]/.test(t)) return null
  const ext = /\.[^./]+$/.exec(oldName)?.[0] ?? ''
  return /\.[^./]+$/.test(t) ? t : t + ext
}

/** The name without its extension, for pre-filling the rename box. */
export const stemOf = (name: string): string => name.replace(/\.[^./]+$/, '') || name
