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

/** Schemes that run code or install things in an editor (clone, extension, MCP deep links): asked every time, never remembered, and shown in full. */
const NEVER_REMEMBERED = new Set(['vscode', 'cursor', 'obsidian'])
export const externalRemembers = (scheme: string): boolean => !NEVER_REMEMBERED.has(scheme)
const FULL_URL_MAX = 2000
/** What the prompt shows of the link: the whole address for an editor scheme (null when it is too long to read, so it is refused), the first 200 characters for the rest. */
export const externalDetail = (scheme: string, url: string): string | null => (externalRemembers(scheme) ? url.slice(0, 200) : url.length <= FULL_URL_MAX ? url : null)

/** Remembered "always allow" answers: scheme -> origins (https://zoom.us). A null origin (a page with none) is never remembered, and a scheme that is never remembered never matches. */
export type ExternalAllow = Record<string, string[]>
export const externalAllowed = (a: ExternalAllow, scheme: string, site: string | null): boolean => !!site && externalRemembers(scheme) && (a[scheme] ?? []).includes(site)
export function withExternalAllowed(a: ExternalAllow, scheme: string, site: string | null): ExternalAllow {
  if (!site || !externalRemembers(scheme) || externalAllowed(a, scheme, site)) return a
  return { ...a, [scheme]: [...(a[scheme] ?? []), site].slice(-200) }
}
