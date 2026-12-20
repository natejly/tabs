/** Wording for the page dialogs Chrome shows and Electron does not: the load-failure details and the HTTP sign-in prompt (main/pageDialogs.ts). */

/** `net::ERR_NAME_NOT_RESOLVED` (Electron's errorDescription) as Chrome's code, `ERR_NAME_NOT_RESOLVED`; '' when it has none. */
export const errCode = (desc: string): string => /ERR_[A-Z0-9_]+/.exec(desc)?.[0] ?? ''

/** The host of a failed address, for "<host> didn't load" lines; '' when the address has none. */
export function failHost(url: string): string {
  try { return new URL(url).host } catch { return '' }
}

/** The sign-in sheet's title line: who is asking, and whether it is a proxy. */
export function authTitle(a: { host: string; isProxy: boolean; realm?: string }): string {
  const who = a.isProxy ? `The proxy ${a.host}` : a.host
  return `${who} requires a username and password${a.realm ? ` (${a.realm})` : ''}`
}
