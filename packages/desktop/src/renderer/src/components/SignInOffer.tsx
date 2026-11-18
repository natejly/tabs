import type { OwnerLoginInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { Button } from '../ui'

/**
 * The strip over a page that shows a sign-in form (WebTab): fill a saved login, or bring this one site's sign-in from Chrome. It only offers; nothing is filled or read until a click.
 * It knows a site and a username, never a password (main fills, main/chromeOwner.ts). Google's own sign-in goes to Chrome, which it accepts.
 */
export function SignInOffer({ host, saved, guestId, onFill, onChrome, onBrought, onClose }: {
  host: string; saved: OwnerLoginInfo[]; guestId(): number | null
  onFill(l: OwnerLoginInfo): void; onChrome(): void; onBrought(): void; onClose(): void
}) {
  const api = window.desktop.chromeOwner
  const [profile, setProfile] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const google = host === 'accounts.google.com'
  useEffect(() => {
    if (saved.length || google || !api) return
    let dead = false
    void api.profiles().then((p) => { if (!dead) setProfile((p.find((x) => x.dir === 'Default') ?? p[0])?.dir ?? null) }).catch(() => {})
    return () => { dead = true }
  }, [api, saved.length, google])
  const bring = async () => {
    const id = guestId()
    if (!api || !profile || id === null) return
    setBusy(true); setErr('')
    const r = await api.runSite(id, profile).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    if (r.cookies + r.passwords === 0) { setErr('Chrome has no sign-in saved for this site.'); return }
    onBrought()
  }
  const lead = google ? 'Google sign-in does not work in Boathouse. Use Chrome for it.' : saved.length ? `Fill your saved login for ${host}?` : `Bring your sign-in for ${host} from Chrome?`
  if (!google && !saved.length && !profile) return null
  return (
    <div className="web-offer" role="region" aria-label="Sign in">
      <div className="web-offer-copy">
        <span>{lead}</span>
        {!google && !saved.length && <span className="hint">{err || 'Only this site is copied. macOS may ask for Keychain access.'}</span>}
      </div>
      <div className="web-offer-act">
        {google && <Button size="sm" variant="primary" onClick={onChrome}>Open in Chrome</Button>}
        {!google && saved.slice(0, 3).map((l, i) => <Button key={l.id} size="sm" variant={i === 0 ? 'primary' : 'secondary'} onClick={() => onFill(l)}>{saved.length > 1 || l.username ? `Fill ${l.username || 'login'}` : 'Fill'}</Button>)}
        {!google && !saved.length && <Button size="sm" variant="primary" loading={busy} onClick={() => void bring()}>Bring from Chrome</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}>Not now</Button>
      </div>
    </div>
  )
}
