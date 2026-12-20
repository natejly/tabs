import { api } from '../../api'
import { runOAuth } from '../../lib/apps'

/** Connect (sign in) for accounts; the OAuth browser and loopback live in the desktop main process. For Google it adds an account, or updates it when the same one signs in again. */
export async function signIn(id: string, loginHint?: string, accountId?: string) {
  await runOAuth({
    listen: () => window.desktop.oauthListen(),
    start: async (redirectUri) => hint((await api.connectApp(id, { step: 'start', redirectUri, ...(accountId ? { accountId } : {}) })) as { url: string }, loginHint),
    open: (url) => window.desktop.oauthResult(url),
    finish: (code, state, x) => { if (x.error) throw new Error(`Sign-in failed: ${x.error}`); return api.connectApp(id, { step: 'finish', code, state }) },
  })
}

/** Ask the sign-in page for one particular account (Reconnect), when the server's URL is a normal https link. */
function hint(r: { url: string }, email?: string): { url: string } {
  if (!email) return r
  try { const u = new URL(r.url); if (u.protocol === 'https:') { u.searchParams.set('login_hint', email); return { ...r, url: u.toString() } } } catch { /* keep the url as given */ }
  return r
}
