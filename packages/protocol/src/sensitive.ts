/** Sites a Bot is not offered by default: banks and payments, password managers, and identity providers other than Google. Importing one needs the owner to type its name. */
const SENSITIVE = new Set([
  'apple.com', 'icloud.com', 'microsoftonline.com', 'live.com', 'okta.com', 'auth0.com', 'onelogin.com', 'duosecurity.com',
  '1password.com', 'bitwarden.com', 'lastpass.com',
  'paypal.com', 'venmo.com', 'stripe.com', 'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'capitalone.com', 'americanexpress.com',
  'schwab.com', 'fidelity.com', 'vanguard.com', 'robinhood.com', 'coinbase.com',
])
// ponytail: a name heuristic, so it misses a bank called "acme.com" and flags "paybacks"-style false positives; the list above is the reliable part.
const LOOKS_FINANCIAL = /bank|credit|invest|broker|wallet|pay\b/

export function isSensitiveSite(site: string): boolean {
  const s = site.toLowerCase().replace(/^\./, '')
  return [...SENSITIVE].some((d) => s === d || s.endsWith(`.${d}`)) || LOOKS_FINANCIAL.test(s)
}
