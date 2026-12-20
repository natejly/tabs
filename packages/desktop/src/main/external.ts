const OPEN_EXTERNALLY = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** The allowlist behind openExternalSafe (kept electron-free so it is testable). Settings deep links are not on it; see privacy.ts. */
export function isOpenableExternally(raw: string): boolean {
  try {
    return OPEN_EXTERNALLY.has(new URL(raw).protocol)
  } catch {
    return false
  }
}

/**
 * Schemes of other apps a page may ask to open (Zoom, FaceTime, Slack...). They are NOT openable on their own (isOpenableExternally stays the allowlist
 * for everything that opens without asking): they only ever go through the "Open <app>?" prompt in pageDialogs.ts, and only for a gesture in an owner's tab.
 */
const APP_SCHEMES: Record<string, string> = {
  mailto: 'your mail app', tel: 'the phone', sms: 'Messages', facetime: 'FaceTime', 'facetime-audio': 'FaceTime', zoommtg: 'Zoom', zoomus: 'Zoom', msteams: 'Microsoft Teams',
  slack: 'Slack', spotify: 'Spotify', webcal: 'your calendar', itms: 'the App Store', 'itms-apps': 'the App Store', music: 'Music', notion: 'Notion', discord: 'Discord',
  tg: 'Telegram', whatsapp: 'WhatsApp', skype: 'Skype', vscode: 'Visual Studio Code', cursor: 'Cursor', obsidian: 'Obsidian', figma: 'Figma', linear: 'Linear',
}

/** The scheme of a link that may be offered to the owner as "Open <app>?", or undefined (javascript:, file:, data:, unknown schemes are never offered). */
export function promptableScheme(raw: string): string | undefined {
  try {
    const p = new URL(raw).protocol.slice(0, -1).toLowerCase()
    return Object.hasOwn(APP_SCHEMES, p) ? p : undefined
  } catch { return undefined }
}
export const isPromptableExternally = (raw: string): boolean => promptableScheme(raw) !== undefined
/** "Open Zoom?" for the prompt. */
export const externalAppName = (scheme: string): string => APP_SCHEMES[scheme] ?? scheme

/** Remembered "always allow" answers: scheme -> sites (registrable domains). A null site (a page with no site) is never remembered. */
export type ExternalAllow = Record<string, string[]>
export const externalAllowed = (a: ExternalAllow, scheme: string, site: string | null): boolean => !!site && (a[scheme] ?? []).includes(site)
export function withExternalAllowed(a: ExternalAllow, scheme: string, site: string | null): ExternalAllow {
  if (!site || externalAllowed(a, scheme, site)) return a
  return { ...a, [scheme]: [...(a[scheme] ?? []), site].slice(-200) }
}
