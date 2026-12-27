/** localhost, 127.0.0.0/8 and [::1]: a page on this Mac, not on the internet. Anything unparsable counts as not loopback. */
export function isLoopbackOrigin(url: string): boolean {
  try { const h = new URL(url).hostname; return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h) } catch { return false }
}
