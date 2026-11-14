import type { ClaudePlanStatus, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { ClaudeSignIn } from '../../plugins/claude-plan/ClaudeSignIn'
import { CLAUDE_INSTALL_URL } from '../../plugins/claude-plan/state'
import { ExtLink } from '../ExtLink'
import { providersChanged } from '../ModelSelect'
import { ACT, claudeFound, claudeOn, claudeReady, FAIL, keyOk, OK, phaseMood, type Phase, type Route } from './connectLogic'
import { ObHead } from './Head'

const KEY_PROVIDERS: ProviderId[] = ['anthropic', 'openai', 'fireworks']
const CARDS: { id: Route; title: string; body: string; note: string; accent: string }[] = [
  { id: 'claude', title: 'Claude plan', body: 'Use your Claude subscription through Claude Code. No API key.', note: '', accent: '#FF8A6B' },
  { id: 'chatgpt', title: 'ChatGPT plan', body: 'Sign in with your ChatGPT account. No API key.', note: 'Opens your browser to sign in', accent: '#5ED3A6' },
  { id: 'key', title: 'API key', body: 'Pay as you go with a key from Anthropic, OpenAI or Fireworks.', note: 'Stored on this Mac only', accent: '#5DB4F6' },
]

/** Model step: three routes, Pebble reacts (thinking while connecting, happy on success, sad with a plain message and Retry on failure). */
export function Connect() {
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [chatgpt, setChatgpt] = useState<{ status: string; sharing: boolean; email?: string } | null>(null)
  const [claude, setClaude] = useState<ClaudePlanStatus | null>(null)
  const [route, setRoute] = useState<Route | ''>('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [fail, setFail] = useState('')
  const [pick, setPick] = useState<ProviderId>('anthropic')
  const [key, setKey] = useState('')
  const load = useCallback(async () => {
    api.providers().then(setProviders).catch(() => {})
    const [g, c] = await Promise.all([api.chatgpt().catch(() => null), api.claudePlan().catch(() => null)])
    setChatgpt(g); setClaude(c)
    return { g, c }
  }, [])
  useEffect(() => { void load() }, [load])

  const done = (r: Route): boolean => (r === 'claude' ? claudeOn(claude) : r === 'chatgpt' ? chatgpt?.status === 'connected' && chatgpt.sharing : providers.some((p) => p.id !== 'local' && p.connected))
  const choose = (r: Route) => { setRoute(r); setFail(''); setPhase(done(r) ? 'connected' : 'idle') }
  const finish = (ok: boolean, r: Route, text = FAIL[r]) => { setPhase(ok ? 'connected' : 'failed'); setFail(ok ? '' : text); if (ok) providersChanged() }
  const act = async () => {
    if (!route || phase === 'connecting' || phase === 'connected') return
    const r = route
    setPhase('connecting'); setFail('')
    try {
      if (r === 'claude') {
        const fresh = await api.claudePlan()
        const ready = claudeReady(fresh)
        if (!ready.ok) { setClaude(fresh); return finish(false, r, ready.text) }
        const on = await api.setClaudePlan({ enabled: true })
        setClaude(on)
        finish(claudeOn(on), r)
      } else if (r === 'chatgpt') {
        await api.connectApp('chatgpt', { step: 'start' })
        const { g } = await load()
        finish(g?.status === 'connected' && g.sharing, r)
      } else {
        await api.setProviderKey(pick, key.trim()); setKey('')
        await load()
        finish(true, r)
      }
    } catch { finish(false, r) }
  }
  const signedIn = async () => {
    setPhase('connecting'); setFail('')
    try { const on = await api.setClaudePlan({ enabled: true }); setClaude(on); finish(claudeOn(on), 'claude') } catch { finish(false, 'claude') }
  }
  const keyBad = route === 'key' && !keyOk(key)
  const found = claudeFound(claude)
  const headline = phase === 'connected' ? 'We are in.' : phase === 'failed' ? 'Hm, that one did not take.' : phase === 'connecting' ? 'Checking...' : 'How should I think?'
  const line = phase === 'connected' ? 'I can reach a model now. On to the next bit.' : phase === 'failed' ? fail : phase === 'connecting' ? 'One moment.' : 'Boathouse needs a model to run on. Pick a route.'
  const connectedKeys = providers.filter((p) => p.id !== 'local' && p.connected)
  return (
    <>
      <ObHead mood={phaseMood(phase)} headline={headline} line={line} bad={phase === 'failed'} size={112} />
      <div className="ob-routes" role="radiogroup" aria-label="Model route">
        {CARDS.map((c) => {
          const sel = route === c.id, ok = done(c.id)
          return (
            <button key={c.id} type="button" role="radio" aria-checked={sel} className="ob-route" style={{ '--acc': c.accent } as React.CSSProperties} onClick={() => choose(c.id)}>
              <span className="ob-route-top"><strong>{c.title}</strong><span className="grow" />{(ok || sel) && <span className="ob-pill-tag">{ok ? 'Connected' : 'Selected'}</span>}</span>
              <span className="ob-route-body">{c.body}</span>
              <span className={c.id === 'claude' && found.ok ? 'ob-route-note ok' : 'ob-route-note'}>{c.id === 'claude' ? found.text : c.note}</span>
            </button>
          )
        })}
      </div>
      <div className="ob-panel">
        {!route && <p>Pick one. You can add the others later in Settings, and switch per Bot from the model row under the composer.</p>}
        {route === 'claude' && !claudeOn(claude) && !found.ok && (
          claude?.state === 'not_installed'
            ? <p className="hint"><ExtLink href={CLAUDE_INSTALL_URL}>Install Claude Code</ExtLink>, then try again.</p>
            : <ClaudeSignIn primary disabled={phase === 'connecting'} onDone={() => void signedIn()} />
        )}
        {route === 'key' && phase !== 'connected' && (
          <form className="ob-keyform" onSubmit={(e) => { e.preventDefault(); if (!keyBad) void act() }}>
            <label className="ob-field">Provider
              <select value={pick} onChange={(e) => setPick(e.target.value as ProviderId)}>
                {KEY_PROVIDERS.map((p) => { const info = providers.find((x) => x.id === p); return <option key={p} value={p}>{info?.name ?? p}{info?.connected ? ' (connected)' : ''}</option> })}
              </select>
            </label>
            <label className="ob-field grow">API key
              <input type="password" autoComplete="off" placeholder="Paste your key" aria-invalid={phase === 'failed'} value={key} onChange={(e) => { setKey(e.target.value); if (phase === 'failed') setPhase('idle') }} />
            </label>
          </form>
        )}
        {route && !(route === 'claude' && !claudeOn(claude) && !found.ok) && (
          <div className="ob-actrow">
            <button type="button" className={phase === 'connected' ? 'btn primary ok' : 'btn primary'} disabled={phase === 'connecting' || phase === 'connected' || keyBad} aria-busy={phase === 'connecting'} onClick={() => void act()}>
              {phase === 'failed' ? 'Retry' : phase === 'connected' ? 'Connected' : phase === 'connecting' ? 'Connecting' : ACT[route]}
            </button>
            {phase === 'connected' && <span className="ob-okline">{route === 'key' && connectedKeys[0]?.last4 ? `${OK.key} (…${connectedKeys[0].last4})` : OK[route]}</span>}
            {phase === 'failed' && <span role="alert" className="ob-badline">{fail}</span>}
          </div>
        )}
      </div>
      <p className="ob-foot-note">Skipping is fine. Without a model some features run locally at lower quality; add a key later in Settings, Models.</p>
    </>
  )
}
