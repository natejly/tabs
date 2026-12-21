import type { ProviderInfo } from '@boathouse/protocol'

/** Status-to-badge decisions for the Models page's Connect section, kept pure so a test can pin every state. */
export type Badge = { text: string; cls: '' | 'ok' | 'bad' | 'warn' }
export type ChatgptRow = { status: string; viaCodex?: boolean; sharing: boolean; email?: string } | null

export interface ChatgptState {
  kind: 'checking' | 'connected' | 'expired' | 'attention' | 'off'
  badge: Badge
  /** Label of the primary button, or null when there is nothing to start. */
  primary: string | null
  /** Label of the quiet sign-out button, or null. */
  secondary: string | null
  /** Plain line under the title: who is signed in, or why the sign-in is not usable. */
  line: string | null
  /** Shown while the browser sign-in is open. */
  pending: string | null
  /** Signed in (usable or not): the only time the billing switches mean anything. */
  signedIn: boolean
}

export const CHATGPT_PENDING = 'Finish signing in in your browser. This page updates when you are done.'

export function chatgptState(row: ChatgptRow, signingIn: boolean): ChatgptState {
  const pending = signingIn ? CHATGPT_PENDING : null
  if (!row) return { kind: 'checking', badge: { text: 'Not connected', cls: '' }, primary: 'Sign in with ChatGPT', secondary: null, line: null, pending, signedIn: false }
  if (row.status === 'connected' && row.sharing) {
    return { kind: 'connected', badge: { text: 'Connected', cls: 'ok' }, primary: null, secondary: row.viaCodex ? 'Disconnect' : 'Sign out', line: row.viaCodex ? 'Using your Codex sign-in for chats. Disconnecting here leaves Codex signed in.' : row.email ? `Signed in as ${row.email}` : 'Signed in', pending, signedIn: true }
  }
  if (row.status === 'reauth_required') {
    return { kind: 'expired', badge: { text: 'Sign-in expired', cls: 'bad' }, primary: 'Sign in again', secondary: null, line: 'Your ChatGPT sign-in ran out. Sign in again to keep using your plan.', pending, signedIn: false }
  }
  if (row.status === 'connected') {
    return { kind: 'attention', badge: { text: 'Needs attention', cls: 'warn' }, primary: 'Sign in again', secondary: 'Sign out', line: 'Signed in, but ChatGPT has not allowed Tabs to use your plan. Sign in again and approve access.', pending, signedIn: true }
  }
  return { kind: 'off', badge: { text: 'Not connected', cls: '' }, primary: 'Sign in with ChatGPT', secondary: null, line: null, pending, signedIn: false }
}

/** The two billing switches only mean something with a plan sign-in and an OpenAI key to fall back to. */
export const billingShown = (s: ChatgptState, openaiHasKey: boolean): boolean => s.signedIn && openaiHasKey

export interface KeyState {
  badge: Badge
  hasKey: boolean
  /** Button that opens the paste field. */
  primary: 'Add key' | 'Replace'
  /** A key saved in Boathouse can be removed here; one from the server environment cannot. */
  canRemove: boolean
  /** "Key ending in abcd", or null. */
  line: string | null
  /** Plain note when the key comes from the server environment. */
  origin: string | null
  /** The failed check, shown under a Not working badge. */
  error: string | null
}

export const KEY_FROM_ENV = 'Set on this computer, not in Tabs.'
export const KEY_FROM_ENV_DEV = 'Set in the server .env file, not in Tabs.'

export function keyState(p: Pick<ProviderInfo, 'connected' | 'error' | 'last4' | 'source'>, dev = false): KeyState {
  const hasKey = !!p.last4
  const badge: Badge = p.connected ? { text: 'Connected', cls: 'ok' } : p.error ? { text: 'Not working', cls: 'bad' } : { text: 'Not connected', cls: '' }
  const origin = p.source === 'env' ? (dev ? KEY_FROM_ENV_DEV : KEY_FROM_ENV) : null
  return { badge, hasKey, primary: hasKey ? 'Replace' : 'Add key', canRemove: p.source === 'settings', line: hasKey ? `Key ending in ${p.last4}` : null, origin, error: p.error ?? null }
}

/** Where to create a key for each built-in provider. */
export const KEY_LINKS: Record<string, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  fireworks: 'https://fireworks.ai/account/api-keys',
}
