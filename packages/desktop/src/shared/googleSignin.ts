import { isWebUrl } from './webUrl'
// Google refuses sign-in inside embedded browsers (accounts.google.com/v3/signin/rejected, "This browser or app may not be secure"). A preload stub (preload/googleSignin.ts) normally lets
// sign-in happen directly in the tab; if Google still rejects, the sign-in goes to the owner's real Chrome and is brought over by the existing per-site Chrome import. This is only the page detection.

export interface GoogleSignIn {
  /** Google already refused this app (the "Couldn't sign you in" page). */
  rejected: boolean
  /** What Chrome opens: the page itself, or for the rejected page a fresh sign-in that keeps its continue= target. */
  chromeUrl: string
  /** Where the tab goes once the sign-in is brought over. */
  next: string
}

// The sign-in families on accounts.google.com: /v3/signin/*, /signin/v2/*, ServiceLogin, AccountChooser, InteractiveLogin, and the OAuth consent screen ("Sign in with Google" on other sites).
const SIGNIN_PATH = /^\/(v3\/)?signin\/|^\/(ServiceLogin|AccountChooser|InteractiveLogin)\b|^\/o\/oauth2\//i
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])$/

/** A Google page that is not a sign-in page (where a signed-in Google session means the chip may offer to connect). Loopback http stands in for Google, as above, for the e2e fixture. */
export function isGooglePage(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  return isWebUrl(raw) && !googleSignIn(raw) && ((u.protocol === 'https:' && /(^|\.)google\.com$/.test(u.hostname)) || (u.protocol === 'http:' && LOOPBACK.test(u.hostname)))
}

/** Null unless `raw` is one of Google's sign-in pages. Loopback http counts too, on the same paths: that is how the e2e fixture stands in for Google without touching it. */
export function googleSignIn(raw: string): GoogleSignIn | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const google = u.protocol === 'https:' && u.hostname === 'accounts.google.com'
  if (!isWebUrl(raw) || !(google || (u.protocol === 'http:' && LOOPBACK.test(u.hostname))) || !SIGNIN_PATH.test(u.pathname)) return null
  const rejected = /rejected/i.test(u.pathname)
  const cont = u.searchParams.get('continue')
  const next = cont && isWebUrl(cont) ? cont : null
  return {
    rejected,
    chromeUrl: !rejected ? u.href : next ? `${u.origin}/ServiceLogin?continue=${encodeURIComponent(next)}` : `${u.origin}/ServiceLogin`,
    next: next ?? (google ? 'https://myaccount.google.com/' : `${u.origin}/`),
  }
}
