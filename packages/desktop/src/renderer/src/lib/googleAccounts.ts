/** Pure helpers for the Google accounts UI (kept free of React so they are tested in node). */

export const ACCOUNT_COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red', 'amber'] as const
export type AccountColor = (typeof ACCOUNT_COLORS)[number]

/** The CSS color for a color name (tokens defined in styles.css for light and dark); unknown names fall back to a neutral grey. */
export const colorVar = (c: unknown): string => (ACCOUNT_COLORS as readonly unknown[]).includes(c) ? `var(--gc-${c as string})` : 'var(--text-3)'
export const colorName = (c: string): string => c.charAt(0).toUpperCase() + c.slice(1)

export interface AccountRef { id?: string; email: string; label?: string; color: string }

/** "Work (me@x.co)" when labelled, else just the email. */
export const accountText = (a: Pick<AccountRef, 'email' | 'label'>): string => (a.label ? `${a.label} (${a.email})` : a.email)

export const HOLD_OPTIONS = [{ value: 0, label: 'Off' }, { value: 10, label: '10 seconds' }, { value: 30, label: '30 seconds' }, { value: 90, label: '90 seconds' }]
export const DEFAULT_HOLD = 90

/** Same rules as the server's PUT /api/apps/google/client; null when both look right. */
export const googleClientError = (clientId: string, secret: string): string | null =>
  !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId.trim()) ? 'Paste the client ID: it ends with .apps.googleusercontent.com'
    : secret.trim().length < 8 || secret.trim().length > 200 ? 'Paste the client secret' : null

/** gmail.new_mail key: '' all; 'LABEL'; 'LABEL@ACCOUNTID'; '@ACCOUNTID' (split on the first '@'; labels never contain one). */
export const composeKey = (label: string, accountId: string): string => (accountId ? `${label}@${accountId}` : label)
export function parseKey(key: string | undefined): { label: string; accountId: string } {
  const k = key ?? ''
  const i = k.indexOf('@')
  return i < 0 ? { label: k, accountId: '' } : { label: k.slice(0, i), accountId: k.slice(i + 1) }
}

/** Per-Bot allowed list after toggling one account. `allowed` null means every account; unchecking from "all" starts from the full list. */
export function toggleAllowed(allIds: string[], allowed: string[] | null, id: string, on: boolean): string[] {
  const cur = allowed ?? allIds
  return on ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id)
}
/** Account ids a Bot's default may be chosen from. */
export const defaultChoices = (allIds: string[], allowed: string[] | null): string[] => (allowed ? allIds.filter((i) => allowed.includes(i)) : allIds)

/** Access levels each service offers (same as the server's OFFERED); Calendar covers Tasks, Drive covers Docs and Sheets. */
const LV = { off: 'Off', read: 'Read', draft: 'Read+draft', full: 'Full' } as const
export const ACCESS = [
  { service: 'gmail', label: 'Gmail', levels: ['off', 'read', 'draft', 'full'] },
  { service: 'calendar', label: 'Calendar & Tasks', levels: ['off', 'read', 'full'] },
  { service: 'drive', label: 'Drive, Docs & Sheets', levels: ['off', 'read', 'full'] },
] as const
export const levelLabel = (l: keyof typeof LV): string => LV[l]
/** Ids of the Bots whose allowed list includes this account (null = every account). */
export const botsUsing = (botIds: string[], prefs: Record<string, { allowed: string[] | null } | undefined>, accountId: string): string[] =>
  botIds.filter((b) => { const al = prefs[b]?.allowed ?? null; return al === null || al.includes(accountId) })

/** Header button labels per app id (the generic Connect/Disconnect become account-aware for Google). */
export const connectLabels: Record<string, { connect: string; disconnect: string; disconnectWhat: string }> = {
  google: { connect: 'Add account', disconnect: 'Remove all accounts', disconnectWhat: 'Revokes Boathouse\'s access to every Google account and deletes their queued emails, drafts and Gmail watch positions.' },
}
