import { InfoBar } from './InfoBar'
import type { OwnerLoginInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import type { GoogleSignIn } from '../../../shared/googleSignin'
import { Button } from '../ui'
import { LINUX, WINDOWS } from '../plugins/chromeimport/ownerLib'
import { t } from '../../../shared/i18n'

/** What the system itself may ask while Chrome's key is read. */
const keyAsk = (): string => WINDOWS ? '' : ` ${LINUX ? t('Your keyring may ask to unlock.') : t('macOS may ask for Keychain access.')}`

/**
 * The strip over a page that shows a sign-in form (WebTab): fill a saved login, or bring this one site's sign-in from Chrome. It only offers; nothing is filled or read until a click.
 * It knows a site and a username, never a password (main fills, main/chromeOwner.ts). Google can refuse sign-in inside apps; a preload stub normally lets it happen directly, and the Chrome offer stays as the fallback, brought back by the same per-site import.
 */
export function SignInOffer({ host, saved, google, guestId, onFill, onChrome, onBrought, onClose }: {
  host: string; saved: OwnerLoginInfo[]; google?: GoogleSignIn | null; guestId(): number | null
  onFill(l: OwnerLoginInfo): void; onChrome(url: string): void; onBrought(next?: string): void; onClose(): void
}) {
  const api = window.desktop.chromeOwner
  const [profile, setProfile] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [none, setNone] = useState(false) // Chrome was read and has nothing for this site: said once, with nothing left to press
  const [opened, setOpened] = useState(false) // Chrome has been opened for the sign-in
  useEffect(() => {
    if ((saved.length && !google) || !api) return
    let dead = false
    void api.profiles().then((p) => { if (!dead) setProfile((p.find((x) => x.dir === 'Default') ?? p[0])?.dir ?? null) }).catch(() => {})
    return () => { dead = true }
  }, [api, saved.length, !!google])
  const bring = async () => {
    const id = guestId()
    if (!api || !profile || id === null) return
    setBusy(true); setErr('')
    const r = await api.runSite(id, profile).catch((e) => ({ ok: false as const, error: String(e?.message ?? e) }))
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    if (r.cookies + r.passwords === 0) { if (google) setErr("Chrome isn't signed in to Google yet."); else setNone(true); return }
    onBrought(google?.next)
  }
  const lead = google ? (opened ? 'Finished signing in? Bring it here' : !google.rejected ? 'Stuck at a passkey? Sign in with Chrome, then we\'ll bring it here.' : "Google doesn't allow sign-in inside apps. Sign in with Chrome, then we'll bring it here.") : saved.length ? `Fill your saved login for ${host}?` : none ? t('Chrome has no sign-in saved for this site.') : `Bring your sign-in for ${host} from Chrome?`
  if (!google && !saved.length && !profile) return null
  const chrome = () => { onChrome(google!.chromeUrl); setOpened(true); setErr('') }
  return (
    <InfoBar label={t('Sign in')} icon="key" message={lead} onClose={onClose}
      detail={google ? (err || opened ? err || `${t('Only your Google sign-in is copied.')}${keyAsk()}` : undefined) : !saved.length && !none ? err || `${t('Only this site is copied.')}${keyAsk()}` : undefined}
      actions={<>
        {google && !opened && <Button size="sm" variant="primary" onClick={chrome}>{t('Sign in with Chrome')}</Button>}
        {google && opened && <Button size="sm" variant="primary" loading={busy} disabled={!profile} onClick={() => void bring()}>{t('Bring it here')}</Button>}
        {google && opened && <Button size="sm" variant="secondary" onClick={chrome}>{t('Open Chrome again')}</Button>}
        {!google && saved.slice(0, 3).map((l, i) => <Button key={l.id} size="sm" variant={i === 0 ? 'primary' : 'secondary'} onClick={() => onFill(l)}>{saved.length > 1 || l.username ? `Fill ${l.username || 'login'}` : t('Fill')}</Button>)}
        {!google && !saved.length && !none && <Button size="sm" variant="primary" loading={busy} onClick={() => void bring()}>{t('Bring from Chrome')}</Button>}
      </>} />
  )
}
