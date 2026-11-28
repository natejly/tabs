import type { AppRow, ProviderId } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { connectLabels } from '../../plugins/google/accountsLib'
import { ConnectMcpDialog } from './ConnectMcpDialog'
import { signIn } from './signIn'
import { Button } from '../../ui'

/** The one Connect action for an app that needs it (`row.connect`): sign in, MCP dialog, inline API key, or go to where it is set up. `onOpenApp` is what an 'app' target does (absent on the app's own page: nothing to show). */
export function ConnectButton({ row, onChanged, onOpenApp, autoStart }: { row: AppRow; onChanged(): void; onOpenApp?(): void; autoStart?: boolean }) {
  const { navigate } = useApp()
  const c = row.connect
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)
  const [key, setKey] = useState('')
  const keyRef = useRef<HTMLInputElement>(null)
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await fn(); onChanged() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  const go = () => {
    if (!c) return
    if (c.kind === 'oauth') void run(() => signIn(row.id))
    else if (c.kind === 'mcp') setDialog(true)
    else if (c.kind === 'key') keyRef.current?.focus()
    else if (c.target === 'app') onOpenApp?.()
    else navigate(c.target)
  }
  const started = useRef(false)
  useEffect(() => { if (autoStart && c && !started.current) { started.current = true; go() } }) // eslint-disable-line react-hooks/exhaustive-deps
  if (!c || (c.kind === 'open' && c.target === 'app' && !onOpenApp)) return null
  const label = (c.kind === 'open' && c.label) || connectLabels[row.id]?.connect || (row.account ? 'Sign in again' : 'Connect')
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation()
  return (
    <span className="row gap wrap connect-btn" onClick={stop}>
      {c.kind === 'key' ? (
        <>
          <input ref={keyRef} className="input" type="password" autoComplete="off" aria-label={`${c.label} API key`} placeholder={`${c.label} API key`} value={key} onChange={(e) => setKey(e.target.value)} />
          <Button type="button" disabled={busy || key.trim().length < 8} loading={busy} onClick={() => run(async () => { await api.setProviderKey(c.provider as ProviderId, key.trim()); setKey('') })} variant="primary" size="sm">Save</Button>
        </>
      ) : <Button type="button" disabled={busy} loading={busy} onClick={go} variant="primary" size="sm">{label}</Button>}
      {err && <span className="hint" role="alert">{err}</span>}
      {dialog && <ConnectMcpDialog row={row} onClose={() => setDialog(false)} onDone={() => { setDialog(false); onChanged() }} />}
    </span>
  )
}
