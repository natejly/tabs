/** localhost, 127.0.0.0/8, 0.0.0.0/8 and their IPv6 spellings: a page on this computer, not on the internet (as isLoopbackHost in the desktop's previewGuard.ts). Anything unparsable counts as not loopback. */
export function isLoopbackOrigin(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/\.$/, '') // URL has normalised numeric forms
    return h === 'localhost' || h.endsWith('.localhost') || /^(127|0)(\.\d{1,3}){3}$/.test(h) || /^\[(::1?|(::ffff:|::|64:ff9b::)(7f[0-9a-f]{2}|[0-9a-f]{0,2}):[0-9a-f]{1,4})\]$/.test(h)
  } catch { return false }
}

/** Why Codex opens no page on this computer (browsermcp.ts preview_open, sessiontools.ts show_tab). */
export const CODEX_NO_PREVIEW = 'Previews are not available to Codex sessions yet: Codex runs with the network off, and a preview would be its only way out.'
