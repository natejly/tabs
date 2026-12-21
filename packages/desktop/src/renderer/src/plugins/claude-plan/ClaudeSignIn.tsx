import { useEffect, useState } from 'react'
import { rich } from '../../lib/i18nRich'
import { api, errText } from '../../api'
import { CLAUDE_LOGIN } from './state'
import { ExtLink } from '../../components/ExtLink'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** "Sign in with Claude": the server runs the CLI's own login and opens the browser. A code field appears only when the CLI asks for one. */
export function ClaudeSignIn({ onDone, primary = false, disabled = false }: { onDone(): void; primary?: boolean; disabled?: boolean }) {
  const [active, setActive] = useState(false)
  const [needsCode, setNeedsCode] = useState(false)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!active) return
    let stop = false
    const tick = async () => {
      try {
        const s = await api.claudeSigninState()
        if (stop) return
        setNeedsCode(!!s.needsCode); setUrl(s.url ?? '')
        if (s.phase === 'done') { setActive(false); onDone() } else if (s.phase === 'failed') { setActive(false); setErr(s.error ?? 'Sign-in failed.') } else if (s.phase === 'idle') setActive(false)
      } catch (e) { if (!stop) { setActive(false); setErr(errText(e)) } }
    }
    const t = setInterval(() => void tick(), 1000)
    return () => { stop = true; clearInterval(t) }
  }, [active, onDone])
  const start = async () => {
    setErr(null); setCode('')
    try { await api.claudeSignin(); setActive(true) } catch (e) { setErr(errText(e)) }
  }
  const send = () => { const c = code.trim(); if (c) void api.claudeSigninCode(c).then(() => { setCode(''); setNeedsCode(false) }).catch((e) => setErr(errText(e))) }
  return (
    <div className="stack">
      <div className="row gap">
        <button type="button" className={primary ? 'btn primary' : 'btn sm primary'} disabled={disabled || active} aria-busy={active} onClick={() => void start()}>{active ? t('Waiting for your browser') : t('Sign in with Claude')}</button>
        {active && <Button type="button" onClick={() => { void api.claudeSigninCancel().catch(() => {}); setActive(false) }} variant="ghost" size="sm">{t('Cancel')}</Button>}
      </div>
      {active && url && <p className="hint">{rich("Browser didn't open? <a>Open the sign-in page</a> here, or on another computer, and paste the code it shows.", { a: (c) => <ExtLink href={url}>{c}</ExtLink> })}</p>}
      {active && needsCode && (
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); send() }}>
          <input type="text" autoComplete="off" aria-label={t('Sign-in code')} placeholder={t('Paste the code if the page shows one')} value={code} onChange={(e) => setCode(e.target.value)} />
          <Button type="submit" disabled={!code.trim()} size="sm">{t('Continue')}</Button>
        </form>
      )}
      {err && <p className="hint" role="alert">{err} {rich('Or run <m>{cmd}</m> in Terminal.', { m: (c) => <span className="mono">{c}</span> }, { cmd: CLAUDE_LOGIN })}</p>}
    </div>
  )
}
