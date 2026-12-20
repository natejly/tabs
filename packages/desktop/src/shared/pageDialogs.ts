/** Wording for the page dialogs Chrome shows and Electron does not: the load-failure details and the HTTP sign-in prompt (main/pageDialogs.ts). */
import { t } from './i18n'

/** `net::ERR_NAME_NOT_RESOLVED` (Electron's errorDescription) as Chrome's code, `ERR_NAME_NOT_RESOLVED`; '' when it has none. */
export const errCode = (desc: string): string => /ERR_[A-Z0-9_]+/.exec(desc)?.[0] ?? ''

/** The host of a failed address, for "<host> didn't load" lines; '' when the address has none. */
export function failHost(url: string): string {
  try { return new URL(url).host } catch { return '' }
}

/** The sign-in sheet's title line: who is asking, and whether it is a proxy. */
export function authTitle(a: { host: string; isProxy: boolean; realm?: string }): string {
  const who = a.isProxy ? t('The proxy {host}', { host: a.host }) : a.host
  return a.realm ? t('{who} requires a username and password ({realm})', { who, realm: a.realm }) : t('{who} requires a username and password', { who })
}

/** The heading Chrome puts on a page's alert, confirm and prompt: "<origin> says". Falls back to the page itself for an address with no origin. */
export function dialogHeading(url: string): string {
  try { const o = new URL(url).origin; return o === 'null' ? t('This page says') : t('{origin} says', { origin: o.replace(/^https?:\/\//, '') }) } catch { return t('This page says') }
}

/**
 * "Prevent this page from creating additional dialogs": the box shows from the second dialog within `windowMs` of the last one; once ticked every later
 * alert, confirm and prompt on the page is dismissed without showing, until the page navigates (`reset`).
 */
export function makeDialogGuard(now: () => number = Date.now, windowMs = 10_000) {
  let last = 0, off = false
  return {
    /** Call for each dialog the page opens: `hide` means drop it unseen, `offer` means show the prevent-more box with it. */
    open(): { hide: boolean; offer: boolean } { const t = now(), offer = !off && last > 0 && t - last < windowMs; last = t; return { hide: off, offer } },
    suppress(): void { off = true },
    reset(): void { off = false; last = 0 },
  }
}

/** One line of the HTTP sign-in a Bot's page asked for and nobody answered (a Bot never signs in itself), for the status the Bot reads. */
export function authStatus(a: { host: string; isProxy: boolean; realm?: string }): string {
  const clip = (x: string) => x.replace(/\s+/g, ' ').trim().slice(0, 120)
  return `${a.isProxy ? 'proxy ' : ''}${clip(a.host)} asked for a username and password${a.realm ? ` (${clip(a.realm)})` : ''}; the owner signs in, you cannot`
}

/** A load failure the owner may click through: Chrome's certificate errors (ERR_CERT_*), not the SSL protocol or hard-fail kinds. */
export const isCertCode = (code: string): boolean => /^ERR_CERT_/.test(code) && !/ERR_CERT_(REVOKED|PINNED_KEY_MISSING|NO_REVOCATION_MECHANISM|UNABLE_TO_CHECK_REVOCATION)$/.test(code)

/** Chrome's hidden bypass: the keys typed on the warning, in order. Returns the rolling buffer and whether it now ends with `thisisunsafe`. */
export function typedUnsafe(buf: string, key: string): { buf: string; hit: boolean } {
  const WORD = 'thisisunsafe'
  const next = key.length === 1 ? (buf + key.toLowerCase()).slice(-WORD.length) : buf
  return { buf: next, hit: next === WORD }
}
