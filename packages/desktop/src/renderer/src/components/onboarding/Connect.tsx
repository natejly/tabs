import type { ClaudePlanStatus, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { ClaudeSignIn } from '../../plugins/claude-plan/ClaudeSignIn'
import { CLAUDE_INSTALL_URL } from '../../plugins/claude-plan/state'
import { ChatGptPaste } from '../ChatGptPaste'
import { ExtLink } from '../ExtLink'
import { Icon } from '../icons'
import { providersChanged } from '../ModelSelect'
import { anyRouteReady, claudeFound, claudeOn, claudeReady, FAIL, HINT_ROUTES, hintOn, localOn, OK, type Route } from './connectLogic'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

const ROWS: { id: Route; title: string; body: string }[] = [
  { id: 'claude', get title() { return t('Claude plan') }, body: 'Use your Claude subscription. No key needed.' },
  { id: 'chatgpt', get title() { return t('ChatGPT plan') }, body: 'Sign in with ChatGPT and use your plan.' },
  { id: 'local', get title() { return t('Local model') }, body: 'Run a model on this Mac (Ollama, LM Studio). Start it, then check again.' },
]

/** Step 2: the same actions as Settings, Models (Claude plan sign-in, Sign in with ChatGPT), in plain rows. */
export function Connect({ onNext, onLater, onOpenSettings }: { onNext(): void; onLater(): void; /** Leave the wizard for Settings, Models (the existing local server setup). */ onOpenSettings?(): void }) {
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [chatgpt, setChatgpt] = useState<{ status: string; viaCodex?: boolean; sharing: boolean } | null>(null)
  const [claude, setClaude] = useState<ClaudePlanStatus | null>(null)
  const [busy, setBusy] = useState<Route | ''>('')
  const [fail, setFail] = useState<{ route: Route; text: string } | null>(null)
  const [open, setOpen] = useState<'' | 'claude'>('')
  const [pasteUrl, setPasteUrl] = useState<string | null>(null) // the server has no browser: finish ChatGPT by pasting the address

  const load = useCallback(async () => {
    const [p, g, c] = await Promise.all([api.providers().catch(() => [] as ProviderInfo[]), api.chatgpt().catch(() => null), api.claudePlan().catch(() => null)])
    setProviders(p); setChatgpt(g); setClaude(c)
    return { g, c }
  }, [])
  useEffect(() => { void load() }, [load])

  const keys = providers.filter((p) => p.id !== 'local' && p.connected)
  const done = (r: Route): boolean => (r === 'claude' ? claudeOn(claude) : r === 'chatgpt' ? chatgpt?.status === 'connected' && chatgpt.sharing === true : r === 'local' ? localOn(providers) : keys.length > 0)
  const connected = anyRouteReady(providers, done('claude'), done('chatgpt'))
  const bad = (route: Route, text = FAIL[route]) => setFail({ route, text })
  const act = async (r: Route) => {
    setFail(null)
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
      } else if (r === 'local') {
        const fresh = await api.providers().catch(() => [] as ProviderInfo[])
        setProviders(fresh)
        if (localOn(fresh)) providersChanged(); else if (onOpenSettings) onOpenSettings(); else bad(r)
      } else {
        const res = await api.connectApp('chatgpt', { step: 'start' })
        if (res.step === 'open_url') { setPasteUrl(String(res.url)); return }
        const { g } = await load()
        if (g?.status === 'connected' && g.sharing) providersChanged(); else bad(r)
      }
    } catch { bad(r) } finally { setBusy('') }
  }
  const signedIn = async () => {
    setBusy('claude'); setFail(null)
    try { const on = await api.setClaudePlan({ enabled: true }); setClaude(on); if (claudeOn(on)) { setOpen(''); providersChanged() } else bad('claude') } catch { bad('claude') } finally { setBusy('') }
  }
  const status = (r: Route): string => (done(r) ? (r === 'key' && keys[0]?.last4 ? `${OK.key} (…${keys[0].last4})` : r === 'claude' ? 'Connected to your Claude plan' : r === 'chatgpt' ? (chatgpt?.viaCodex ? 'Connected through Codex' : 'Connected to your ChatGPT plan') : r === 'local' ? 'Connected to a local model server' : 'Using your API key') : r === 'claude' && claudeFound(claude).ok ? claudeFound(claude).text : ROWS.find((x) => x.id === r)!.body)
  return (
    <div className="setup-col" style={{ width: 520 }}>
      <div className="setup-title"><h1>{t('Connect a model')}</h1><p>{t('Bots think with a model. Sign in with a plan you already pay for.')}</p></div>
      <div className="setup-rows">
        {ROWS.map((r) => (
          <div key={r.id} className="setup-row" data-route={r.id}>
            <div className="setup-row-text"><strong>{r.title}</strong><span className={done(r.id) ? 'on' : undefined}>{status(r.id)}</span></div>
            {done(r.id) && <span className="setup-check" role="img" aria-label={t('Connected')}><Icon name="check" size={16} /></span>}
            {(!done(r.id) || r.id === 'key') && <Button type="button" disabled={busy !== ''} loading={busy === r.id} onClick={() => void act(r.id)} size="sm">{busy === r.id ? t('Connecting') : r.id === 'local' ? t('Set up') : r.id === 'key' ? t('Add key') : t('Connect')}</Button>}
          </div>
        ))}
        {HINT_ROUTES.map((h) => (
          <div key={h.id} className="setup-row" data-route={h.id}>
            <div className="setup-row-text"><strong>{h.title}</strong><span className={hintOn(providers, h.id) ? 'on' : undefined}>{hintOn(providers, h.id) ? t('Connected') : t(h.body)}</span></div>
            {hintOn(providers, h.id) && <span className="setup-check" role="img" aria-label={t('Connected')}><Icon name="check" size={16} /></span>}
          </div>
        ))}
      </div>
      {open === 'claude' && !claudeOn(claude) && <div className="setup-panel"><ClaudeSignIn primary disabled={busy !== ''} onDone={() => void signedIn()} /></div>}
      {pasteUrl && !done('chatgpt') && <div className="setup-panel"><ChatGptPaste url={pasteUrl} onDone={() => { setPasteUrl(null); void load().then(({ g }) => { if (g?.status === 'connected' && g.sharing) providersChanged() }) }} onCancel={() => setPasteUrl(null)} /></div>}
      {fail && <p className="setup-bad" role="alert">{fail.text}{fail.route === 'claude' && claude?.state === 'not_installed' && <> <ExtLink href={CLAUDE_INSTALL_URL}>{t('Install Claude Code')}</ExtLink></>}</p>}
      <p className="setup-note" role="status">{connected ? t('Ready. You can continue.') : t('No model yet. Bots cannot reply until you add one in Settings, Models.')}</p>
      <div className="setup-nav">
        <button type="button" className="setup-quiet" onClick={onLater}>{t('Do this later')}</button>
        <button type="button" className="setup-primary" disabled={!connected} onClick={onNext}>{t('Continue')}</button>
      </div>
    </div>
  )
}
