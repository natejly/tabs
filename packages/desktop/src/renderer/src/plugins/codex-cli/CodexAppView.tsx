import { SETTINGS_PATHS, CODE_ENGINE_LABELS, type CodeSession, type CodexLogin, type CodexStatus } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { Button, Skeleton } from '../../ui'
import { useApp } from '../../context'
import { emit } from '../../lib/bus'
import { ReposSettings } from '../claude-code/ReposSettings'
import { usePoll } from '../coding/hooks'
import { codexApi } from './api'
import { t } from '../../../../shared/i18n'

const CODEX_URL = 'https://developers.openai.com/codex/cli'
const badge = (s: CodexStatus): { text: string; cls: string } => (s.state === 'ready' ? { text: 'Ready', cls: 'ok' } : s.state === 'not_installed' ? { text: 'Not installed', cls: '' } : s.state === 'signed_out' ? { text: 'Not signed in', cls: '' } : { text: 'Problem', cls: 'bad' })
const SESSION_STATE: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Waiting for you', idle: 'Idle', failed: 'Failed', stopped: 'Stopped', done: 'Done' }

/** Sign-in without a Terminal: the owner opens OpenAI's page and types the code shown here; Codex stores its own login. */
function SignIn({ onDone }: { onDone(): void }) {
  const [login, setLogin] = useState<CodexLogin>({ phase: 'idle' })
  const [err, setErr] = useState<string | null>(null)
  const waiting = login.phase === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void codexApi.login().then((l) => { setLogin(l); if (l.phase === 'done') onDone() }).catch(() => undefined), 1500)
    return () => clearInterval(t)
  }, [waiting, onDone])
  const start = async () => { setErr(null); try { setLogin(await codexApi.startLogin()) } catch (e) { setErr(errText(e)) } }
  const cancel = async () => { try { setLogin(await codexApi.cancelLogin()) } catch (e) { setErr(errText(e)) } }
  return (
    <div className="stack gap-2">
      {!waiting && <div className="row gap"><Button size="sm" onClick={() => void start()}>{t('Sign in with ChatGPT')}</Button><span className="hint">{rich('Or run <c>codex login</c> in Terminal, then Check again.', { c: (x) => <code>{x}</code> })}</span></div>}
      {waiting && !login.url && <Skeleton lines={1} />}
      {waiting && login.url && (
        <div className="stack gap-2" role="group" aria-label={t('Codex sign-in')}>
          <span>{rich('1. Open <a>{host}</a> and sign in.', { a: (c) => <ExtLink href={login.url ?? ''}>{c}</ExtLink> }, { host: new URL(login.url).host })}</span>
          <span>{rich('2. Enter this code: <c>{code}</c>', { c: (x) => <strong data-codex-code>{x}</strong> }, { code: login.code })}</span>
          <div className="row gap"><span className="hint grow">{t('Waiting for you to finish. Codex keeps the login itself; Tabs never sees it.')}</span><Button size="sm" onClick={() => void cancel()}>{t('Cancel')}</Button></div>
        </div>
      )}
      {login.phase === 'failed' && <p className="error-text" role="alert">{login.error}</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
}

function Sessions() {
  const { data } = usePoll(codexApi.sessions, 5000)
  const rows: CodeSession[] = data ?? []
  return (
    <section className="card stack gap-2" aria-label={t('Codex sessions')}>
      <strong>{t('Coding')}</strong>
      {!data && <Skeleton lines={2} />}
      {data && !rows.length && <p className="hint">{t('No Codex sessions yet. Pick Codex as a Bot\'s coding engine, then ask the Bot to start one.')}</p>}
      {rows.slice(0, 20).map((s) => (
        <div key={s.id} className="row gap" data-session={s.id}>
          <span className="grow truncate">{s.title}</span>
          <span className="hint truncate">{s.cwd.split('/').pop()}</span>
          <span className={`badge ${s.state === 'failed' ? 'bad' : s.state === 'waiting' ? 'warn' : ''}`.trim()}>{SESSION_STATE[s.state] ?? s.state}</span>
        </div>
      ))}
    </section>
  )
}

/** The Codex app's page: CLI status and sign-in, what Codex runs with, its sessions, and the repos and permissions it shares with Claude Code. */
export function CodexAppView({ plugin }: { plugin: { enabledGlobally: boolean }; onChanged(): void }) {
  const { devMode } = useApp()
  const [st, setSt] = useState<CodexStatus | null>(null)
  const [defaultEngine, setDefault] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async (fresh = false) => {
    setBusy(true); setNote(null)
    try { const [c, d] = await Promise.all([codexApi.status(fresh), api.defaultCodingEngine()]); setSt(c); setDefault(d.engine) } catch (e) { setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (!plugin.enabledGlobally) return null
  const b = st ? badge(st) : null
  const ready = st?.state === 'ready'
  return (
    <div className="stack gap-4">
      <section className="card stack gap-2" aria-label={t('Codex status')}>
        <div className="row gap"><strong className="grow">{t('Codex CLI')}</strong>{b && <span className={`badge ${b.cls}`.trim()}>{b.text}</span>}</div>
        <p className="hint">{t('Runs coding sessions with your own Codex sign-in. Every shell command and file change still waits for your approval here.')}</p>
        {!st && <Skeleton lines={1} />}
        {st?.state === 'not_installed' && <p className="hint">{rich('<a>Install Codex</a> (<c>brew install codex</c>), then Check again.', { a: (c) => <ExtLink href={CODEX_URL}>{c}</ExtLink>, c: (x) => <code>{x}</code> })}</p>}
        {st && st.state !== 'ready' && st.state !== 'not_installed' && st.hint && st.state !== 'signed_out' && <p className="hint" role="alert">{st.hint}</p>}
        {st?.state === 'signed_out' && <SignIn onDone={() => void load(true)} />}
        {st?.version && <p className="hint">{t('Codex {version}{v1}', { version: st.version, v1: st.path ? ` · ${st.path}` : '' })}</p>}
        {ready && <p className="hint">{st!.auth === 'apiKey' ? t('Signed in with an API key.') : `Signed in with ChatGPT${st!.plan ? ` (${st!.plan})` : ''}. ChatGPT sign-ins only run chats you are in; an API key also runs background work.`}</p>}
        <div className="row gap"><Button size="sm" disabled={busy} loading={busy} onClick={() => void load(true)}>{t('Check again')}</Button></div>
        {note && <div className="error-text" role="alert">{note}</div>}
      </section>
      {ready && (
        <section className="card stack gap-2" aria-label={t('Codex defaults')}>
          <strong>{t('Defaults')}</strong>
          <div className="row gap"><span className="hint grow">{t('The default coding engine is {v0}. A Bot can pick its own in its settings.', { v0: defaultEngine ? CODE_ENGINE_LABELS[defaultEngine as keyof typeof CODE_ENGINE_LABELS] ?? defaultEngine : '…' })}</span><Button variant="ghost" size="sm" onClick={() => emit('navigate', 'settings:models')}>{t('Change in {codingAgents}', { codingAgents: SETTINGS_PATHS.codingAgents })}</Button></div>
          <p className="hint">{t('Model: {v0}', { v0: st!.models.length ? `${st!.models.find((m) => m.isDefault)?.label ?? st!.models[0]!.label} unless the session or Bot names another Codex model. Codex offers ${st!.models.map((m) => m.label).slice(0, 6).join(', ')}.` : "Codex's own default." })}</p>
          <p className="hint">{t('Approvals: Codex asks before every command (except its short list of read-only ones) and every file change, and runs in a workspace-only sandbox without network. Skip permissions apply as for Claude Code.')}</p>
        </section>
      )}
      <Sessions />
      {devMode && <ReposSettings />}
    </div>
  )
}
CodexAppView.showWhenNotReady = true
