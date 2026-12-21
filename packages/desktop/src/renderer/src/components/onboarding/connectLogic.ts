import type { ClaudePlanStatus, ProviderInfo } from '@boathouse/protocol'

export type Route = 'claude' | 'chatgpt' | 'local' | 'key'
export const KEY_MIN = 8
export const keyOk = (k: string): boolean => k.trim().length >= KEY_MIN

export const OK: Record<Route, string> = { claude: 'Connected through your Claude plan.', chatgpt: 'Signed in with ChatGPT.', local: 'A local model server is running.', key: 'Key saved on this Mac.' }
export const FAIL: Record<Route, string> = {
  local: 'I could not find a running local model server. Start one, then check again.',
  claude: 'I could not reach Claude Code. Open it once, sign in, then try again.',
  chatgpt: 'The sign-in did not finish. Close the browser tab and try again.',
  key: 'That key did not work. Check you copied all of it, then try again.',
}
export const NOT_INSTALLED = 'I could not find Claude Code on this Mac. Install it, sign in, then try again.'

/** What the Claude card says about this Mac, from the plan plugin's own check (`claude auth status`, never a token). null status = the check itself could not run. */
export function claudeFound(st: ClaudePlanStatus | null): { text: string; ok: boolean } {
  if (!st) return { text: 'Could not check for Claude Code', ok: false }
  if (st.state === 'not_installed') return { text: 'Claude Code not found on this Mac', ok: false }
  if (st.state === 'signed_in') return { text: `Found Claude Code on this Mac${st.plan ? ` (${st.plan} plan)` : ''}`, ok: true }
  return { text: st.state === 'expired' ? 'Found Claude Code, sign-in expired' : 'Found Claude Code, not signed in', ok: false }
}

/** After a fresh status check: ready to switch the plan on, or the plain reason it is not. */
export function claudeReady(st: ClaudePlanStatus | null): { ok: true } | { ok: false; text: string } {
  if (st?.state === 'signed_in') return { ok: true }
  return { ok: false, text: st?.state === 'not_installed' ? NOT_INSTALLED : FAIL.claude }
}

/** Already connected before this visit (Back and forward again): the route needs no action. */
export const claudeOn = (st: ClaudePlanStatus | null): boolean => st?.state === 'signed_in' && st.enabled

/** A local model server is running and lists a model. */
export const localOn = (providers: ProviderInfo[]): boolean => providers.some((p) => p.id === 'local' && p.connected)

/** Routes that have no sign-in button here: the owner turns them on in Settings. A known list, never free text. */
export const HINT_ROUTES = [
  { id: 'cursor', title: 'Cursor', body: 'Turn on in Settings > Connections > Apps.' },
  { id: 'grok', title: 'Grok', body: 'Turn on in Settings > Connections > Apps.' },
] as const
export const hintOn = (providers: ProviderInfo[], id: (typeof HINT_ROUTES)[number]['id']): boolean => providers.some((p) => p.id === id && p.connected)

/** Is any route ready, so the step can continue. `chatgpt` and `claude` are the already-computed sign-in answers. */
export const anyRouteReady = (providers: ProviderInfo[], claude: boolean, chatgpt: boolean): boolean => claude || chatgpt || localOn(providers) || HINT_ROUTES.some((h) => hintOn(providers, h.id))
