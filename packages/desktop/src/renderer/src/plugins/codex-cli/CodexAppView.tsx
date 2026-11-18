import { CODE_ENGINE_LABELS, type CodeSession, type CodexLogin, type CodexStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { Button, Skeleton, Switch } from '../../ui'
import { ReposSettings } from '../claude-code/ReposSettings'
import { usePoll } from '../coding/hooks'
import { codexApi } from './api'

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
      {!waiting && <div className="row gap"><Button size="sm" onClick={() => void start()}>Sign in with ChatGPT</Button><span className="hint">Or run <code>codex login</code> in Terminal, then Check again.</span></div>}
      {waiting && !login.url && <Skeleton lines={1} />}
      {waiting && login.url && (
        <div className="stack gap-2" role="group" aria-label="Codex sign-in">
          <span>1. Open <ExtLink href={login.url}>{new URL(login.url).host}</ExtLink> and sign in.</span>
          <span>2. Enter this code: <strong data-codex-code>{login.code}</strong></span>
          <div className="row gap"><span className="hint grow">Waiting for you to finish. Codex keeps the login itself; Boathouse never sees it.</span><Button size="sm" onClick={() => void cancel()}>Cancel</Button></div>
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
    <section className="card stack gap-2" aria-label="Codex sessions">
      <strong>Sessions</strong>
      {!data && <Skeleton lines={2} />}
      {data && !rows.length && <p className="hint">No Codex sessions yet. Pick Codex as a Bot's coding engine, then ask the Bot to start one.</p>}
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
  const [st, setSt] = useState<CodexStatus | null>(null)
  const [defaultEngine, setDefault] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async (fresh = false) => {
    setBusy(true); setNote(null)
    try { const [c, d] = await Promise.all([codexApi.status(fresh), api.opencodeStatus()]); setSt(c); setDefault(d.defaultEngine) } catch (e) { setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const makeDefault = async (on: boolean) => { setBusy(true); try { setDefault((await api.setCodingEngine(on ? 'codex' : 'claude-code')).defaultEngine) } catch (e) { setNote(errText(e)) } finally { setBusy(false) } }
  if (!plugin.enabledGlobally) return null
  const b = st ? badge(st) : null
  const ready = st?.state === 'ready'
  return (
    <div className="stack gap-4">
      <section className="card stack gap-2" aria-label="Codex status" data-setting="apps.view.codex-cli">
        <div className="row gap"><strong className="grow">Codex CLI</strong>{b && <span className={`badge ${b.cls}`.trim()}>{b.text}</span>}</div>
        <p className="hint">Runs coding sessions with your own Codex sign-in. Every shell command and file change still waits for your approval here.</p>
        {!st && <Skeleton lines={1} />}
        {st?.state === 'not_installed' && <p className="hint"><ExtLink href={CODEX_URL}>Install Codex</ExtLink> (<code>brew install codex</code>), then Check again.</p>}
        {st && st.state !== 'ready' && st.state !== 'not_installed' && st.hint && st.state !== 'signed_out' && <p className="hint" role="alert">{st.hint}</p>}
        {st?.state === 'signed_out' && <SignIn onDone={() => void load(true)} />}
        {st?.version && <p className="hint">Codex {st.version}{st.path ? ` · ${st.path}` : ''}</p>}
        {ready && <p className="hint">{st!.auth === 'apiKey' ? 'Signed in with an API key.' : `Signed in with ChatGPT${st!.plan ? ` (${st!.plan})` : ''}. ChatGPT sign-ins only run chats you are in; an API key also runs background work.`}</p>}
        <div className="row gap"><Button size="sm" disabled={busy} loading={busy} onClick={() => void load(true)}>Check again</Button></div>
        {note && <div className="error-text" role="alert">{note}</div>}
      </section>
      {ready && (
        <section className="card stack gap-2" aria-label="Codex defaults">
          <strong>Defaults</strong>
          <div className="row gap"><span className="grow">Use Codex for new coding sessions <span className="hint">(a Bot can pick its own engine in its settings; today the default is {defaultEngine ? CODE_ENGINE_LABELS[defaultEngine as keyof typeof CODE_ENGINE_LABELS] ?? defaultEngine : '…'})</span></span><Switch label="Use Codex for new coding sessions" checked={defaultEngine === 'codex'} disabled={busy || defaultEngine === null} onChange={(v) => void makeDefault(v)} /></div>
          <p className="hint">Model: {st!.models.length ? `${st!.models.find((m) => m.isDefault)?.label ?? st!.models[0]!.label} unless the session or Bot names another Codex model. Codex offers ${st!.models.map((m) => m.label).slice(0, 6).join(', ')}.` : "Codex's own default."}</p>
          <p className="hint">Approvals: Codex asks before every command (except its short list of read-only ones) and every file change, and runs in a workspace-only sandbox without network. Skip permissions and the Coding permission list below apply as for Claude Code.</p>
        </section>
      )}
      <Sessions />
      <ReposSettings />
    </div>
  )
}
CodexAppView.showWhenNotReady = true
