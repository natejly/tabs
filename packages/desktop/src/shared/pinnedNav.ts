import { registrableDomain } from '@boathouse/protocol'

/** Whether a navigation of a pinned page leaves its site: that goes to a new tab (a pinned page stays on its site). Sign-in providers stay in the page. */
const STAY = new Set(['google.com', 'apple.com', 'microsoft.com', 'live.com', 'microsoftonline.com', 'github.com', 'okta.com', 'auth0.com', 'facebook.com', 'amazon.com'])
export function leavesSite(homeUrl: string, to: string): boolean {
  try {
    const a = registrableDomain(new URL(homeUrl).hostname), b = registrableDomain(new URL(to).hostname)
    return !!a && !!b && a !== b && !STAY.has(b)
  } catch { return false }
}
