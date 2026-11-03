import { useCallback, useEffect, useState } from 'react'
import { api, type GoogleAccount } from '../../api'
import { Row } from '../../widgets/kit'
import { accountText, colorVar, type AccountRef } from './accountsLib'

/** Small "which Google account" marker: a color dot and the label or email. Renders nothing without an email. */
export function AccountChip({ account }: { account?: Partial<AccountRef> | null }) {
  const email = typeof account?.email === 'string' ? account.email : ''
  if (!email) return null
  const label = typeof account?.label === 'string' && account.label ? account.label : undefined
  return (
    <span className="acc-chip" title={email} aria-label={`Google account ${accountText({ email, label })}`}>
      <span className="acc-dot" style={{ background: colorVar(account?.color) }} aria-hidden="true" />
      <span className="acc-text truncate">{label ? <><strong>{label}</strong> <span className="acc-email">{email}</span></> : email}</span>
    </span>
  )
}

/** The chip on its own card row, only when the card data carries an account. */
export const CardAccount = ({ d }: { d: any }) => (d?.account?.email ? <Row><AccountChip account={d.account} /></Row> : null)

// One shared list for every card and the settings view; `refresh` re-fetches for all subscribers.
let cache: GoogleAccount[] | null = null
let inflight: Promise<void> | null = null
const subs = new Set<() => void>()
const load = (): Promise<void> => (inflight ??= api.googleAccounts().then((r) => { cache = r; subs.forEach((f) => f()) }).finally(() => { inflight = null }))

/** The connected Google accounts (cached across components). `accounts` is null until the first fetch lands. */
export function useGoogleAccounts(): { accounts: GoogleAccount[] | null; error: unknown; refresh(): Promise<void> } {
  const [, tick] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const refresh = useCallback(() => load().then(() => setError(null), (e) => { setError(e) }), [])
  useEffect(() => {
    const f = () => tick((n) => n + 1)
    subs.add(f)
    if (cache === null) void refresh()
    return () => { subs.delete(f) }
  }, [refresh])
  return { accounts: cache, error, refresh }
}
