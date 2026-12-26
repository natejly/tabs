import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, errText, req } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Switch } from '../../ui'
import { SecretSourceInput } from '../secrets/SecretSourceInput'
import { schemaPatch } from '../SchemaSettings'
import { t } from '../../../../shared/i18n'

type Source = 'saved' | 'reference' | 'env' | 'cli' | 'none'
interface HostView { kind: string; label: string; signIn: string; env: string[]; unverified: boolean; email: boolean; hosts: string[]; host: string; source: Source; last4?: string; emailSaved?: string; rest: boolean }
interface Hosts { enabled: boolean; hosts: HostView[] }

const SOURCE: Record<Source, string> = { saved: 'Saved here', reference: '1Password reference', env: 'Server environment', cli: 'Command line sign-in', none: 'No token' }

function One({ h, on, done }: { h: HostView; on: boolean; done: (r: Hosts) => void }) {
  const [token, setToken] = useState('')
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null)
  const run = (p: Promise<unknown>, after?: (r: unknown) => void) => { setMsg(null); p.then((r) => after?.(r)).catch((e) => setMsg({ bad: true, text: errText(e) })) }
  return (
    <SettingRow label={h.label} desc={`${t(SOURCE[h.source])}${h.last4 ? ` ...${h.last4}` : ''}. ${h.signIn}`} block>
      {() => (
        <div className="stack gap-2" data-testid={`source-token-${h.kind}`}>
          {msg && <Banner kind={msg.bad ? 'error' : 'info'}>{msg.text}</Banner>}
          {h.email && <input className="input" aria-label={`${h.label} email`} placeholder={t('Atlassian email (leave empty for an access token)')} style={{ width: 'min(100%, 360px)' }} value={email} onChange={(e) => setEmail(e.target.value)} />}
          <SecretSourceInput label={`${h.label} token`} value={token} onChange={setToken} input={(p) => <input className="input mono grow" type="password" autoComplete="off" aria-label={`${h.label} token`} placeholder={h.last4 ? `...${h.last4}` : t('Token')} value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />
          <div className="row gap">
            <Button size="sm" disabled={!on || !token.trim()} onClick={() => run(req<Hosts>('PUT', `/api/sourcecontrol/tokens/${h.kind}`, { token: token.trim(), ...(email.trim() ? { email: email.trim() } : {}) }), (r) => { setToken(''); done(r as Hosts) })}>{t('Save')}</Button>
            {(h.source === 'saved' || h.source === 'reference') && <Button size="sm" variant="secondary" onClick={() => run(req<Hosts>('DELETE', `/api/sourcecontrol/tokens/${h.kind}`), (r) => done(r as Hosts))}>{t('Remove')}</Button>}
            {h.rest && <Button size="sm" variant="secondary" disabled={!on || h.source === 'none'} onClick={() => run(req<{ ok: boolean; who?: string; error?: string }>('POST', `/api/sourcecontrol/check/${h.kind}`, {}), (r) => { const c = r as { ok: boolean; who?: string; error?: string }; setMsg({ bad: !c.ok, text: c.ok ? `${t('Signed in as')} ${c.who ?? '?'}` : c.error ?? t('Could not sign in') }) })}>{t('Check')}</Button>}
          </div>
        </div>
      )}
    </SettingRow>
  )
}

/**
 * A token per host, saved sealed on this computer, as a 1Password reference, or taken from the server environment. Shown only as its last four characters.
 * The tokens are the owner's: Bots never see them, every call goes through the server's fixed endpoint list, and each use is logged without the value. Off until the switch is on.
 * `children` (the host list) sits between the switch and the tokens: the list says which hosts need one.
 */
export function SourceTokens({ reload, children }: { reload: () => Promise<void>; children?: ReactNode }) {
  const [d, setD] = useState<Hosts | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => { req<Hosts>('GET', '/api/sourcecontrol/hosts').then(setD, (e) => setErr(errText(e))) }, [])
  useEffect(load, [load])
  const flip = (v: boolean) => { setErr(null); api.patchSettings(schemaPatch('sourcecontrol', 'tokens', v)).then(() => { load(); void reload() }).catch((e) => setErr(errText(e))) }
  const shown = d?.hosts.filter((h) => d.enabled || h.source === 'saved' || h.source === 'reference') ?? []
  return (
    <>
      {err && <Banner kind="error">{err}</Banner>}
      <SettingRow setting="sourcecontrol.tokens" label={t('Use saved host tokens')} desc={t('While off, no token is read or sent anywhere.')}>
        <Switch label={t('Use saved host tokens')} checked={!!d?.enabled} disabled={!d} onChange={flip} />
      </SettingRow>
      {children}
      {shown.length > 0 && <h3 className="code-group">{t('Host tokens')}</h3>}
      {shown.length > 0 && <p className="hint">{t('Keys for hosts without a command line tool. Bots never see them.')}</p>}
      {d && shown.map((h) => <One key={h.kind} h={h} on={d.enabled} done={(r) => { setD(r); void reload() }} />)}
    </>
  )
}
