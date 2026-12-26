import type { PasskeyAsk, PasskeyReply } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import { Banner, Button, Dialog, RadioGroup } from '../ui'
import { notifyError } from '../context'

const TITLE: Record<PasskeyAsk['kind'], (site: string) => string> = {
  create: (site) => t('Save a passkey for {site}?', { site }),
  get: (site) => t('Sign in to {site} with your passkey?', { site }),
  exists: (site) => t('You already have a passkey for {site}', { site }),
  none: (site) => t('Tabs has no passkey for {site}', { site }),
}

/** A tab that is not on screen cannot put a prompt up. A popup is its own window, so it has no element here. */
const onScreen = (guestId: number): boolean => {
  const w = [...document.querySelectorAll<HTMLElement & { getWebContentsId?(): number }>('webview')].find((x) => { try { return x.getWebContentsId?.() === guestId } catch { return false } })
  return !w || w.checkVisibility({ visibilityProperty: true, opacityProperty: true })
}

/** A site in a Browser tab asks to make or use a passkey (main/passkeys.ts). Mounted once at the app root: the prompt is the app's own, a page cannot draw or press it. */
export function PasskeyPrompt() {
  const [ask, setAsk] = useState<PasskeyAsk | null>(null)
  useEffect(() => window.desktop?.passkeys?.onAsk((a) => (onScreen(a.guestId) ? setAsk(a) : void window.desktop.passkeys!.answer(a.id, { t: 'cancel' }))), [])
  useEffect(() => window.desktop?.passkeys?.onEnd((e) => setAsk((a) => (a?.id === e.id ? null : a))), [])
  return ask ? <Prompt key={ask.id} ask={ask} onDone={() => setAsk(null)} /> : null
}

function Prompt({ ask, onDone }: { ask: PasskeyAsk; onDone(): void }) {
  const [account, setAccount] = useState(ask.accounts[0]?.id ?? '')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const pinField = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // As the site-permission bar: nothing can be pressed for the first half second, so a click aimed at the page cannot land here.
  const [armed, setArmed] = useState(false)
  useEffect(() => { const x = setTimeout(() => setArmed(true), 500); return () => clearTimeout(x) }, [])
  const send = async (reply: PasskeyReply) => {
    if (busy) return
    setBusy(true); setErr('')
    const wrong = await window.desktop.passkeys!.answer(ask.id, reply).catch((e: unknown) => (e instanceof Error ? e.message : String(e)))
    setBusy(false)
    if (wrong) { setErr(t(wrong)); setPin(''); setAgain(''); pinField.current?.focus() } else onDone()
  }
  const fresh = ask.verify === 'new-pin'
  const needsPin = ask.verify === 'pin' || fresh
  const ok = () => {
    if (fresh && pin !== again) return setErr(t('The two PINs are not the same.'))
    void send({ t: 'ok', ...(account ? { account } : {}), ...(needsPin ? { pin } : {}) })
  }
  const useful = ask.kind === 'create' || ask.kind === 'get'
  const chrome = async () => { await window.desktop.openInChrome?.(ask.url).catch(notifyError); void send({ t: 'cancel' }) }
  return (
    <Dialog size="sm" title={TITLE[ask.kind](ask.site)} onClose={() => void send({ t: 'cancel' })}
      footer={ask.kind === 'exists' ? <Button variant="primary" disabled={!armed} onClick={() => void send({ t: 'cancel' })}>{t('OK')}</Button> : <>
        <Button variant="ghost" onClick={() => void send({ t: 'cancel' })}>{t('Cancel')}</Button>
        <Button variant="secondary" disabled={!armed || busy} onClick={() => void send({ t: 'key' })}>{t('Use a security key')}</Button>
        {useful && <Button variant="primary" loading={busy} disabled={!armed || (needsPin && !pin) || (fresh && !again)} onClick={ok}>{ask.kind === 'create' ? t('Save passkey') : t('Sign in')}</Button>}
        {ask.kind === 'none' && <Button variant="primary" disabled={!armed} onClick={() => void chrome()}>{t('Open in Chrome')}</Button>}
      </>}>
      <form className="stack gap" data-testid="passkey-prompt" onSubmit={(e) => { e.preventDefault(); if (useful && armed && !busy) ok() }}>
        {ask.kind === 'create' && <p>{ask.account ? t('For {account}. It is kept on this computer only, so keep another way to sign in.', { account: ask.account }) : t('It is kept on this computer only, so keep another way to sign in.')}</p>}
        {ask.kind === 'exists' && <p>{t('Sign in with the one you have, or remove it in Settings > Browser first.')}</p>}
        {ask.kind === 'none' && <p>{t('Passkeys saved in iCloud, Chrome or on your phone work in Chrome, not here. To use Tabs, sign in another way, then add a new passkey on the site.')}</p>}
        {ask.kind === 'get' && (ask.accounts.length > 1
          ? <RadioGroup label={t('Account')} value={account} onChange={setAccount} options={ask.accounts.map((a) => ({ value: a.id, label: a.name }))} />
          : <p>{t('As {account}.', { account: ask.accounts[0]?.name ?? '' })}</p>)}
        {fresh && <p className="hint">{t('Choose a PIN for your passkeys. Tabs asks for it each time a site uses one.')}</p>}
        {needsPin && <label className="field"><span>{fresh ? t('New PIN') : t('PIN')}</span><input ref={pinField} type="password" autoFocus autoComplete="off" value={pin} onChange={(e) => { setPin(e.target.value); setErr('') }} /></label>}
        {fresh && <label className="field"><span>{t('PIN again')}</span><input type="password" autoComplete="off" value={again} onChange={(e) => setAgain(e.target.value)} /></label>}
        {ask.verify === 'touchid' && useful && <p className="hint">{t('Touch ID confirms it is you.')}</p>}
        {ask.weak && ask.kind === 'create' && <Banner kind="warn">{t('This computer has no keyring, so saved passkeys are only lightly protected.')}</Banner>}
        {err && <Banner kind="error">{err}</Banner>}
        <input type="submit" hidden />
      </form>
    </Dialog>
  )
}
