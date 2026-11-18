import type { ClaudePlanStatus, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { ClaudeSignIn } from '../../plugins/claude-plan/ClaudeSignIn'
import { CLAUDE_INSTALL_URL } from '../../plugins/claude-plan/state'
import { ExtLink } from '../ExtLink'
import { Icon } from '../icons'
import { providersChanged } from '../ModelSelect'
import { claudeFound, claudeOn, claudeReady, FAIL, keyOk, OK, type Route } from './connectLogic'
import { Button } from '../../ui'

const KEY_PROVIDERS: ProviderId[] = ['anthropic', 'openai', 'fireworks']
const ROWS: { id: Route; title: string; body: string }[] = [
  { id: 'claude', title: 'Claude plan', body: 'Use your Claude subscription. No key needed.' },
  { id: 'chatgpt', title: 'ChatGPT plan', body: 'Sign in with ChatGPT and use your plan.' },
  { id: 'key', title: 'API key', body: 'Anthropic, OpenAI and others. The provider bills you per use.' },
]

/** Step 2: the same actions as Settings, Models (Claude plan sign-in, Sign in with ChatGPT, API key), in plain rows. Nothing here stores a key anywhere new. */
export function Connect({ onNext, onLater }: { onNext(): void; onLater(): void }) {
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [chatgpt, setChatgpt] = useState<{ status: string; sharing: boolean } | null>(null)
  const [claude, setClaude] = useState<ClaudePlanStatus | null>(null)
  const [busy, setBusy] = useState<Route | ''>('')
  const [fail, setFail] = useState<{ route: Route; text: string } | null>(null)
  const [open, setOpen] = useState<'' | 'key' | 'claude'>('')
  const [pick, setPick] = useState<ProviderId>('anthropic')
  const [key, setKey] = useState('')
  const load = useCallback(async () => {
    const [p, g, c] = await Promise.all([api.providers().catch(() => [] as ProviderInfo[]), api.chatgpt().catch(() => null), api.claudePlan().catch(() => null)])
    setProviders(p); setChatgpt(g); setClaude(c)
    return { g, c }
  }, [])
  useEffect(() => { void load() }, [load])

  const keys = providers.filter((p) => p.id !== 'local' && p.connected)
  const done = (r: Route): boolean => (r === 'claude' ? claudeOn(claude) : r === 'chatgpt' ? chatgpt?.status === 'connected' && chatgpt.sharing === true : keys.length > 0)
  const connected = ROWS.some((r) => done(r.id))
  const bad = (route: Route, text = FAIL[route]) => setFail({ route, text })
  const act = async (r: Route) => {
    setFail(null)
    if (r === 'key') return setOpen(open === 'key' ? '' : 'key')
    setBusy(r)
    try {
      if (r === 'claude') {
        const fresh = await api.claudePlan()
        setClaude(fresh)
        const ready = claudeReady(fresh)
        if (!ready.ok) { if (fresh.state === 'not_installed') bad(r, ready.text); else setOpen('claude'); return }
        const on = await api.setClaudePlan({ enabled: true })
        setClaude(on)
        if (claudeOn(on)) providersChanged(); else bad(r)
      } else {
        await api.connectApp('chatgpt', { step: 'start' })
        const { g } = await load()
        if (g?.status === 'connected' && g.sharing) providersChanged(); else bad(r)
      }
    } catch { bad(r) } finally { setBusy('') }
  }
  const signedIn = async () => {
    setBusy('claude'); setFail(null)
    try { const on = await api.setClaudePlan({ enabled: true }); setClaude(on); if (claudeOn(on)) { setOpen(''); providersChanged() } else bad('claude') } catch { bad('claude') } finally { setBusy('') }
  }
  const saveKey = async () => {
    setBusy('key'); setFail(null)
    try { await api.setProviderKey(pick, key.trim()); setKey(''); setOpen(''); await load(); providersChanged() } catch { bad('key') } finally { setBusy('') }
  }
  const status = (r: Route): string => (done(r) ? (r === 'key' && keys[0]?.last4 ? `${OK.key} (…${keys[0].last4})` : r === 'claude' ? 'Connected to your Claude plan' : r === 'chatgpt' ? 'Connected to your ChatGPT plan' : 'Using your API key') : r === 'claude' && claudeFound(claude).ok ? claudeFound(claude).text : ROWS.find((x) => x.id === r)!.body)
  return (
    <div className="setup-col" style={{ width: 520 }}>
      <div className="setup-title"><h1>Connect a model</h1><p>Bots think with a model. Use a plan you already pay for, or add a key.</p></div>
      <div className="setup-rows">
        {ROWS.map((r) => (
          <div key={r.id} className="setup-row" data-route={r.id}>
            <div className="setup-row-text"><strong>{r.title}</strong><span className={done(r.id) ? 'on' : undefined}>{status(r.id)}</span></div>
            {done(r.id) && <span className="setup-check" role="img" aria-label="Connected"><Icon name="check" size={16} /></span>}
            {(!done(r.id) || r.id === 'key') && <Button type="button" disabled={busy !== ''} loading={busy === r.id} onClick={() => void act(r.id)} size="sm">{busy === r.id ? 'Connecting' : r.id === 'key' ? 'Add key' : 'Connect'}</Button>}
          </div>
        ))}
      </div>
      {open === 'claude' && !claudeOn(claude) && <div className="setup-panel"><ClaudeSignIn primary disabled={busy !== ''} onDone={() => void signedIn()} /></div>}
      {open === 'key' && (
        <form className="setup-panel setup-key" onSubmit={(e) => { e.preventDefault(); if (keyOk(key)) void saveKey() }}>
          <select aria-label="Provider" value={pick} onChange={(e) => setPick(e.target.value as ProviderId)}>
            {KEY_PROVIDERS.map((p) => <option key={p} value={p}>{providers.find((x) => x.id === p)?.name ?? p}</option>)}
          </select>
          <input type="password" autoComplete="off" aria-label="API key" placeholder="Paste your key" value={key} onChange={(e) => setKey(e.target.value)} />
          <Button type="submit" disabled={!keyOk(key) || busy !== ''} size="sm">Save</Button>
        </form>
      )}
      {fail && <p className="setup-bad" role="alert">{fail.text}{fail.route === 'claude' && claude?.state === 'not_installed' && <> <ExtLink href={CLAUDE_INSTALL_URL}>Install Claude Code</ExtLink></>}</p>}
      <p className="setup-note" role="status">{connected ? `Ready. ${ROWS.filter((r) => done(r.id)).map((r) => status(r.id)).join('. ')}.` : 'No model yet. Bots cannot reply until you add one in Settings, Models.'}</p>
      <div className="setup-nav">
        <button type="button" className="setup-quiet" onClick={onLater}>Do this later</button>
        <button type="button" className="setup-primary" disabled={!connected} onClick={onNext}>Continue</button>
      </div>
    </div>
  )
}
