/** `boathouse://connect/<id>` -> the plugin id, or null. */
export const parseConnectLink = (href: string): string | null => {
  const m = /^boathouse:\/\/connect\/([^/?#\s]+)\/?$/.exec(href.trim())
  if (!m) return null
  try { return decodeURIComponent(m[1]) } catch { return null }
}
