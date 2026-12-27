/**
 * Google sign-in refuses Electron ("This browser or app may not be secure") because `window.chrome` is an empty object here; real Chrome has
 * `app`, `csi` and `loadTimes`. Probed against the live site: a Chrome UA, "Google Chrome" brands, or a Firefox UA with no client hints all still fail,
 * these three stubs alone pass. Applied only on the sign-in host, from a session preload (main/web.ts; shared/googleSignin.ts is the separate, page-detecting sign-in-via-Chrome offer), so other sites see stock Electron.
 */
export const GOOGLE_SIGNIN_HOSTS = ['accounts.google.com']
export const isGoogleSignInHost = (host: string): boolean => GOOGLE_SIGNIN_HOSTS.includes(host.toLowerCase())

/** Runs in the page's main world, before the page's own scripts. Self-contained: it is stringified. */
export function chromeGlobals(): void {
  const w = window as unknown as { chrome?: Record<string, unknown> }
  const c = w.chrome ?? (w.chrome = {})
  const now = () => Date.now() / 1000
  c.app = {
    isInstalled: false,
    InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
    RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
    getDetails: () => null,
    getIsInstalled: () => false,
    runningState: () => 'cannot_run',
  }
  c.csi = () => ({ onloadT: Date.now(), startE: Date.now(), pageT: 1000, tran: 15 })
  c.loadTimes = () => ({ requestTime: now(), startLoadTime: now(), commitLoadTime: now(), finishDocumentLoadTime: 0, finishLoadTime: 0, firstPaintTime: 0, firstPaintAfterLoadTime: 0, navigationType: 'Other', wasFetchedViaSpdy: true, wasNpnNegotiated: true, npnNegotiatedProtocol: 'h2', wasAlternateProtocolAvailable: false, connectionInfo: 'h2' })
}

/** The page's own view of the user agent, in step with the header this host gets (main/webGuard.ts PLAIN_UA_HOSTS). Self-contained like the above. */
export function plainUserAgent(ua: string): void {
  Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true, enumerable: true })
}
