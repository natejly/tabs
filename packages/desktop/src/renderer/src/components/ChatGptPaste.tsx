import { useState } from 'react'
import { rich } from '../lib/i18nRich'
import { api, errText } from '../api'
import { Button } from '../ui'
import { ExtLink } from './ExtLink'
import { t } from '../../../shared/i18n'

/** The server has no browser (a headless box): open the link on any computer, sign in, then paste the address the page ends on (it will not load). */
export function ChatGptPaste({ url, onDone, onCancel }: { url: string; onDone(): void; onCancel(): void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const send = async () => {
    setBusy(true); setErr(null)
    try { await api.connectApp('chatgpt', { step: 'paste', url: text.trim() }); onDone() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack">
      <p className="hint">{rich('The server has no browser. <a>Open the ChatGPT sign-in page</a>, sign in, then copy the address the browser ends on (the page itself will not load) and paste it here.', { a: (c) => <ExtLink href={url}>{c}</ExtLink> })}</p>
      <form className="row gap" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <input type="text" autoComplete="off" aria-label={t('Address after sign-in')} placeholder={t('http://127.0.0.1:…/auth/callback?code=…')} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={busy || !text.trim()} loading={busy} size="sm">{t('Finish')}</Button>
        <Button type="button" onClick={() => { void api.connectApp('chatgpt', { step: 'cancel' }).catch(() => {}); onCancel() }} variant="ghost" size="sm">{t('Cancel')}</Button>
      </form>
      {err && <p className="hint" role="alert">{err}</p>}
    </div>
  )
}
