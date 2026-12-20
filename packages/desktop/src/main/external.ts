const OPEN_EXTERNALLY = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** The allowlist behind openExternalSafe (kept electron-free so it is testable). Settings deep links are not on it; see privacy.ts. */
export function isOpenableExternally(raw: string): boolean {
  try {
    return OPEN_EXTERNALLY.has(new URL(raw).protocol)
  } catch {
    return false
  }
}
