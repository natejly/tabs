import { CODE_ENGINE_LABELS, LAUNCH_ENGINES, PROFILE_BADGE_MAX, PROFILE_COLORS, PROFILE_ENGINES, PROFILE_NAME_MAX, isProfileEngine, profileInitials, type EngineProfile, type ProfileEngine, type ProfileLogin, type ProfilesRes, type ProfileStatus } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errText } from '../../api'
import { useApp } from '../../context'
import { ExtLink } from '../../components/ExtLink'
import { askConfirm, Button, Select, Skeleton } from '../../ui'
import { AccountBadge } from './AccountBadge'
import { LaunchEditor } from './LaunchEditor'
import { profilesApi } from './api'
import { t } from '../../../../shared/i18n'

const NOTE: Record<ProfileEngine, string> = {
  'claude-code': 'Each extra account signs in on its own. Sign in opens Claude\'s own login.',
  codex: 'Each extra account signs in on its own. Sign in shows a one-time code to enter on OpenAI\'s page.',
}
// Dev mode keeps the folder and env-var detail.
const NOTE_DEV: Record<ProfileEngine, string> = {
  'claude-code': 'Each extra account has its own folder (CLAUDE_CONFIG_DIR). Sign in opens Claude\'s own login for that folder.',
  codex: 'Each extra account has its own CODEX_HOME. Sign in shows a one-time code to enter on OpenAI\'s page.',
}
const badge = (s?: ProfileStatus, busy?: boolean): { text: string; cls: string } =>
  busy || !s ? { text: 'Checking', cls: '' } : s.state === 'signed_in' ? { text: s.plan ? `Signed in · ${s.plan}` : 'Signed in', cls: 'ok' } : s.state === 'signed_out' ? { text: 'Not signed in', cls: '' } : s.state === 'not_installed' ? { text: 'Not installed', cls: '' } : { text: 'Problem', cls: 'bad' }

/** Sign in for one extra account: the vendor's own flow. Boathouse shows a link or a one-time code at most and never sees the login. */
function SignIn({ engine, p, onDone }: { engine: ProfileEngine; p: EngineProfile; onDone(): void }) {
  const [login, setLogin] = useState<ProfileLogin>({ phase: 'idle' })
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const waiting = login.phase === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void profilesApi.login(engine, p.id).then((l) => { setLogin(l); if (l.phase === 'done') onDone() }).catch(() => undefined), 1500)
    return () => clearInterval(t)
  }, [waiting, engine, p.id, onDone])
  const start = async () => { setErr(null); try { setLogin(await profilesApi.startLogin(engine, p.id)) } catch (e) { setErr(errText(e)) } }
  const cancel = async () => { try { setLogin(await profilesApi.cancelLogin(engine, p.id)) } catch (e) { setErr(errText(e)) } }
  const send = async () => { const c = code.trim(); if (!c) return; try { setLogin(await profilesApi.sendCode(engine, p.id, c)); setCode('') } catch (e) { setErr(errText(e)) } }
  return (
    <div className="stack gap-2">
      {!waiting && <div className="row gap"><Button size="sm" onClick={() => void start()}>{t('Sign in')}</Button></div>}
      {waiting && (
        <div className="stack gap-2" role="group" aria-label={`Sign in ${p.name}`}>
          {login.url ? <span>{rich('Open <a>{host}</a> and sign in.', { a: (c) => <ExtLink href={login.url ?? ''}>{c}</ExtLink> }, { host: new URL(login.url).host })}{login.code ? <> {rich('Enter the code <c>{code}</c>.', { c: (x) => <strong className="mono">{x}</strong> }, { code: login.code })}</> : null}</span> : <Skeleton lines={1} />}
          {login.needsCode && (
            <form className="row gap" onSubmit={(e) => { e.preventDefault(); void send() }}>
              <input type="text" autoComplete="off" aria-label={t('Sign-in code')} placeholder={t('Paste the code if the page shows one')} value={code} onChange={(e) => setCode(e.target.value)} />
              <Button type="submit" size="sm" disabled={!code.trim()}>{t('Continue')}</Button>
            </form>
          )}
          <div className="row gap"><span className="hint grow">{t('Waiting for you to finish. The CLI keeps the login itself; Tabs never sees it.')}</span><Button size="sm" onClick={() => void cancel()}>{t('Cancel')}</Button></div>
        </div>
      )}
      {login.phase === 'failed' && <p className="error-text" role="alert">{login.error}</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
}

function Row({ engine, p, reload }: { engine: ProfileEngine; p: EngineProfile; reload(): void }) {
  const { devMode } = useApp()
  const [st, setSt] = useState<ProfileStatus>()
  const [busy, setBusy] = useState(true)
  const [editing, setEditing] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [showHint, setShowHint] = useState(false)
  const [more, setMore] = useState(false)
  const [badgeText, setBadgeText] = useState(p.badge ?? '')
  const style = async (o: { color?: string; badge?: string }) => { try { await profilesApi.style(p.id, o); setErr(null); reload() } catch (e) { setErr(errText(e)) } }
  const alive = useRef(true)
  useEffect(() => () => void (alive.current = false), [])
  const check = useCallback(async () => {
    setBusy(true)
    try { const s = await profilesApi.status(engine, p.id); if (alive.current) setSt(s) } catch (e) { if (alive.current) setSt({ state: 'error', hint: errText(e) }) } finally { if (alive.current) setBusy(false) }
  }, [engine, p.id])
  useEffect(() => { void check() }, [check])
  const b = badge(st, busy)
  const rename = async () => { if (editing === null) return; try { await profilesApi.rename(p.id, editing); setEditing(null); setErr(null); reload() } catch (e) { setErr(errText(e)) } }
  const remove = async () => {
    if (!(await askConfirm({ title: `Remove the ${p.name} account?`, body: `This deletes its folder and its sign-in on the computer that runs Tabs. Sessions that ran under it can't be resumed.`, confirmLabel: t('Remove'), danger: true }))) return
    try { await profilesApi.remove(p.id); reload() } catch (e) { setErr(errText(e)) }
  }
  const needsHint = !!st && st.state !== 'signed_in' && st.state !== 'signed_out' && !!st.hint
  return (
    <li className="stack gap-2" aria-label={`${CODE_ENGINE_LABELS[engine]} account ${p.name}`}>
      <div className="row gap">
        {editing === null ? <><AccountBadge p={p} /><strong className="grow">{p.name}</strong></> : (
          <form className="row gap grow" onSubmit={(e) => { e.preventDefault(); void rename() }}>
            <input type="text" aria-label={t('Account name')} maxLength={PROFILE_NAME_MAX} value={editing} onChange={(e) => setEditing(e.target.value)} autoFocus />
            <Button type="submit" size="sm">{t('Save')}</Button><Button size="sm" onClick={() => { setEditing(null); setErr(null) }}>{t('Cancel')}</Button>
          </form>
        )}
        {p.default && <span className="hint">{devMode ? t('CLI\'s own sign-in') : t('Your main sign-in')}</span>}
        <span className={`badge ${b.cls}`.trim()} title={devMode ? st?.hint : undefined}>{b.text}</span>
        <Button size="sm" disabled={busy} onClick={() => void check()}>{t('Check')}</Button>
        {needsHint && !(devMode || showHint) && <Button size="sm" onClick={() => setShowHint(true)}>{t('Set up')}</Button>}
        <Button size="sm" aria-expanded={more} onClick={() => setMore(!more)}>{more ? t('Hide environment') : t('Environment')}</Button>
        {!p.default && editing === null && <><Button size="sm" onClick={() => setEditing(p.name)}>{t('Rename')}</Button><Button size="sm" onClick={() => void remove()}>{t('Remove')}</Button></>}
      </div>
      {needsHint && (devMode || showHint
        ? <p className="hint" role="alert">{st!.hint}</p>
        : <p className="hint">{st!.state === 'not_installed' ? t('This engine is not set up on this computer yet.') : t('Something is wrong with this account.')}</p>)}
      {!p.default && st?.state !== 'signed_in' && st?.state !== 'not_installed' && <SignIn engine={engine} p={p} onDone={() => void check()} />}
      {more && !p.default && (
        <div className="row gap" role="group" aria-label={`Look of ${p.name}`}>
          <Select label={t('Colour')} value={p.color ?? ''} options={[{ value: '', label: t('No colour') }, ...PROFILE_COLORS.map((c) => ({ value: c, label: c[0]!.toUpperCase() + c.slice(1) }))]} onChange={(c) => void style({ color: c })} />
          <input type="text" aria-label={t('Badge')} placeholder={profileInitials(p.name)} maxLength={PROFILE_BADGE_MAX} value={badgeText} onChange={(e) => setBadgeText(e.target.value)} onBlur={() => { if (badgeText !== (p.badge ?? '')) void style({ badge: badgeText }) }} style={{ width: 64 }} />
        </div>
      )}
      {more && isProfileEngine(engine) && <LaunchEditor engine={engine} profile={p.id} />}
      {err && <p className="error-text" role="alert">{err}</p>}
    </li>
  )
}

function Group({ engine, list, reload }: { engine: ProfileEngine; list: EngineProfile[]; reload(): void }) {
  const { devMode } = useApp()
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const add = async () => {
    setErr(null)
    const n = name.trim().toLowerCase().replace(/\s+/g, ' ') // the server checks the same; saying it here avoids a failed request
    if (/^(default|normal|main|usual|regular|claude|claude code|codex|cursor|opencode)$/.test(n)) return setErr(`"${name.trim()}" is reserved for the CLI's own sign-in`)
    if (list.some((p) => p.name.toLowerCase() === n)) return setErr(`There is already a ${CODE_ENGINE_LABELS[engine]} account called "${name.trim()}"`)
    try { await profilesApi.add(engine, name); setName(''); reload() } catch (e) { setErr(errText(e)) }
  }
  return (
    <section className="stack gap-3" style={{ borderTop: '1px solid var(--border, rgba(128,128,128,.28))', paddingTop: 14 }} role="group" aria-label={`${CODE_ENGINE_LABELS[engine]} accounts`} data-setting={`models.accounts.${engine}`}>
      <h4>{CODE_ENGINE_LABELS[engine]}</h4>
      <p className="hint">{(devMode ? NOTE_DEV : NOTE)[engine]}</p>
      <ul className="stack gap-3" style={{ listStyle: 'none', padding: 0, margin: 0 }}>{list.map((p) => <Row key={p.id} engine={engine} p={p} reload={reload} />)}</ul>
      <form className="row gap" onSubmit={(e) => { e.preventDefault(); void add() }}>
        <input type="text" aria-label={`New ${CODE_ENGINE_LABELS[engine]} account name`} placeholder={t('Name, e.g. Work')} maxLength={PROFILE_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" size="sm" disabled={!name.trim()}>{t('Add account')}</Button>
      </form>
      {err && <p className="error-text" role="alert">{err}</p>}
    </section>
  )
}

/** Settings > Models: several accounts per coding engine. Owner only: anyone else sees nothing. */
export function ProfilesCard() {
  const { devMode } = useApp()
  const [all, setAll] = useState<ProfilesRes | null>(null)
  const [hidden, setHidden] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const reload = useCallback(() => { void profilesApi.list().then(setAll).catch((e) => { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) }) }, [])
  useEffect(reload, [reload])
  if (hidden) return null
  return (
    <div className="card stack gap-3" role="group" aria-label={t('Engine accounts')} data-setting="models.engine-accounts">
      <strong>{devMode ? t('Engine accounts') : t('Coding accounts')}</strong>
      <p className="hint">{t('Keep a work and a personal login for the same coding engine. Pick the account when you start a session, or tell a Bot ("use my work Claude"). Tabs never reads a login: each CLI keeps its own in its own folder. OpenCode and other agents have no accounts.')}</p>
      {!all && !note && <Skeleton lines={2} />}
      {all && PROFILE_ENGINES.map((e) => <Group key={e} engine={e} list={all[e]} reload={reload} />)}
      {all && LAUNCH_ENGINES.filter((e) => !isProfileEngine(e)).map((e) => (
        <section key={e} className="stack gap-3" style={{ borderTop: '1px solid var(--border, rgba(128,128,128,.28))', paddingTop: 14 }} role="group" aria-label={`${CODE_ENGINE_LABELS[e]} environment`} data-setting={`models.launch.${e}`}>
          <h4>{CODE_ENGINE_LABELS[e]}</h4>
          <LaunchEditor engine={e} profile="default" />
        </section>
      ))}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
