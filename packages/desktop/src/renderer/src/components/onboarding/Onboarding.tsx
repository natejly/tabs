import type { Agent, AgentStatus, AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { COLORS } from '../../lib/bean'
import { emit, on } from '../../lib/bus'
import { openAppNext } from '../../lib/tour'
import { Banner, Field, MarkOnWater, Modal } from '../../ui'
import { AppIcon } from '../apps/AppIcon'
import { Pebble } from '../Pebble'
import { botInput, botNameOk, botPatch, NAME_MAX, ROLE_MAX, type BotDraft } from './bot'
import { CARD_COPY, connectedIds, imessageComingSoon, onboardingCards } from './cards'
import { chipsFor } from './examplePrompts'
import { FIELD_MAX, newNotes, parseOwnerNotes, type About } from './profile'
import { PLAIN } from '../../lib/plain'
import { PhoneAccess } from './PhoneAccess'
import { SetupChecklist } from '../SetupChecklist'
import { nextStep, prevStep, skipPhoneStep, tourSteps, type Step } from './steps'

const TITLES: Record<Step, string> = { 1: 'Welcome to Boathouse', 2: 'About you', 3: 'Meet another Bot', 4: 'Connect apps', 5: 'Phone access (Tailscale)', 6: 'Try it' }
const MOOD: Record<Step, AgentStatus> = { 1: 'working', 2: 'thinking', 3: 'idle', 4: 'waiting', 5: 'waiting', 6: 'working' }
const PALETTE = Object.entries(COLORS)

/** First-run welcome tour (also replayed from Settings). Server decides when to show it; every step is skippable. */
export function Onboarding() {
  const { agents, refreshAgents, select, navigate, devMode } = useApp()
  const main = agents.find((a) => a.isMain) ?? agents[0]
  const [mode, setMode] = useState<'closed' | 'open' | 'away'>('closed')
  const [step, setStep] = useState<Step>(1)
  const [about, setAbout] = useState<About>({ name: '', basedIn: '', does: '' })
  const [have, setHave] = useState<string[]>([])
  const [bot, setBot] = useState<BotDraft>({ name: '', color: PALETTE[0]![1], role: '' })
  const made = useRef<Agent | null>(null)
  const [rows, setRows] = useState<AppRow[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [skipPhone, setSkipPhone] = useState(false)

  const start = useCallback(async () => {
    setStep(1); setErr(null); made.current = null; setBot({ name: '', color: PALETTE[0]![1], role: '' })
    const [lines, apps, bind, ob] = await Promise.all([
      api.memories(undefined, 'owner').catch(() => []),
      api.apps().catch(() => [] as AppRow[]),
      api.bind().catch(() => ({ hosts: [] as string[] })),
      api.onboarding().catch(() => ({ phoneDone: false })),
    ])
    setSkipPhone(skipPhoneStep({ hosts: bind.hosts ?? [], done: ob.phoneDone === true }))
    const texts = lines.map((l) => l.text)
    setHave(texts); setAbout(parseOwnerNotes(texts)); setRows(apps)
    setMode('open')
  }, [])
  // Fresh install: the setup card lives in the main Bot's chat. Replay from Settings still opens the tour.
  useEffect(() => {
    let dead = false
    api.onboarding().then(async (s) => {
      if (dead || !s.show) return
      await api.startOnboarding(false)
      emit('refresh-chat')
    }).catch(() => {})
    return () => { dead = true }
  }, [])
  useEffect(() => on('open-onboarding', () => { void start() }), [start])
  useEffect(() => on('resume-setup', () => {
    void api.startOnboarding(true).then(() => emit('refresh-chat')).catch(notifyError)
  }), [])

  // Step 4: pick up a connection finished in Settings > Apps.
  useEffect(() => {
    if (mode !== 'open' || step !== 4) return
    const t = setInterval(() => { api.apps().then(setRows).catch(() => {}) }, 2000)
    return () => clearInterval(t)
  }, [mode, step])

  const cards = onboardingCards(rows)
  const hasCards = cards.length > 0
  const finish = useCallback(() => { setMode('closed'); void api.completeOnboarding().catch(notifyError) }, [])

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr(null)
    try { await f(); setStep((s) => nextStep(s, hasCards, skipPhone)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const saveAbout = () => run(async () => {
    if (!main) return
    for (const n of newNotes(about, have)) await api.remember(main.id, n, true)
    setHave((h) => [...h, ...newNotes(about, h)])
  })
  const saveBot = () => run(async () => {
    if (!botNameOk(bot.name)) return
    if (made.current) {
      const p = botPatch(made.current, bot)
      if (Object.keys(p).length) made.current = await api.updateAgent(made.current.id, p)
    } else made.current = await api.createAgent(botInput(bot))
    await refreshAgents()
  })
  const tryPrompt = async (text: string) => {
    const target = made.current?.id ?? main?.id
    if (!target) return finish()
    setBusy(true); setErr(null)
    try { await api.sendPrompt(target, text); finish(); select(target) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const connect = (id: string, go = false) => { openAppNext(id, go); setMode('away'); navigate('apps') }

  if (mode === 'closed' || !main) return null
  if (!devMode) {
    return (
      <Modal size="sm" title={PLAIN.welcomeTitle} label="Welcome" onClose={finish}
        footer={<button className="btn primary" onClick={finish}>{PLAIN.welcomeAction}</button>}>
        <p className="ob-lead">{PLAIN.welcomeBody}</p>
      </Modal>
    )
  }
  if (mode === 'away') return <button className="btn primary ob-pill" onClick={() => { setMode('open'); setStep(4); navigate('chat') }}>Continue welcome tour</button>

  const nameBad = bot.name.trim() !== '' && !botNameOk(bot.name)
  const primary: [string, () => void, boolean] =
    step === 1 ? ['Get started', () => setStep(2), false]
    : step === 2 ? [newNotes(about, have).length ? 'Save and continue' : 'Next', saveAbout, busy]
    : step === 3 ? [bot.name.trim() ? 'Create Bot' : 'Skip', saveBot, busy || nameBad]
    : step === 4 ? ['Next', () => setStep(nextStep(4, hasCards, skipPhone)), false]
    : step === 5 ? ['', () => {}, true]
    : ['Just start chatting', finish, busy]
  const avatar = step === 3 ? { id: 'new-bot', name: bot.name || 'New Bot', color: bot.color } : { id: main.id, name: main.name }
  const chips = chipsFor(connectedIds(rows))
  const connected = connectedIds(rows)

  return (
    <Modal size="sm" title={TITLES[step]} label="Welcome tour" onClose={finish}
      footer={
        <>
          <button className="btn ghost" onClick={() => setStep((s) => prevStep(s, hasCards, skipPhone))} disabled={step === 1 || busy}>Back</button>
          <span className="ob-dots" role="img" aria-label={`Step ${tourSteps(hasCards, skipPhone).indexOf(step) + 1} of ${tourSteps(hasCards, skipPhone).length}`}>{tourSteps(hasCards, skipPhone).map((n) => <i key={n} className={n === step ? 'on' : ''} />)}</span>
          {step !== 5 && <button className="btn primary" onClick={primary[1]} disabled={primary[2]}>{primary[0]}</button>}
        </>
      }>
      <div className="ob" onKeyDown={(e) => { if (e.key === 'Enter' && !primary[2] && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); primary[1]() } }}>
        <div className="ob-hero">
          {step === 1 ? <MarkOnWater size={120} /> : <Pebble agent={avatar} status={MOOD[step]} size={88} />}
        </div>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {step === 1 && <p className="ob-lead">Your own Bots, on your own computer.</p>}
        {step === 2 && (
          <>
            <p className="hint">Every Bot will know this. It is saved to your shared memory; change it anytime there.</p>
            <Field label="Your name">{(id) => <input id={id} autoFocus maxLength={FIELD_MAX} value={about.name} onChange={(e) => setAbout({ ...about, name: e.target.value })} />}</Field>
            <Field label="Where are you based? (optional)">{(id) => <input id={id} maxLength={FIELD_MAX} value={about.basedIn} onChange={(e) => setAbout({ ...about, basedIn: e.target.value })} />}</Field>
            <Field label="What do you do? (optional)">{(id) => <input id={id} maxLength={FIELD_MAX} value={about.does} onChange={(e) => setAbout({ ...about, does: e.target.value })} />}</Field>
          </>
        )}
        {step === 3 && (
          <>
            <p className="hint">Boathouse is your main Bot. Add another with its own job, or skip.</p>
            <Field label="Name" error={nameBad ? `At most ${NAME_MAX} characters` : undefined}>{(id) => <input id={id} autoFocus maxLength={NAME_MAX + 10} value={bot.name} onChange={(e) => setBot({ ...bot, name: e.target.value })} />}</Field>
            <Field label="Color">
              <div className="ob-swatches" role="radiogroup" aria-label="Color">
                {PALETTE.map(([n, hex]) => <button key={n} type="button" role="radio" aria-checked={bot.color === hex} aria-label={n} title={n} className={bot.color === hex ? 'on' : ''} style={{ background: hex }} onClick={() => setBot({ ...bot, color: hex })} />)}
              </div>
            </Field>
            <Field label="What should it help with? (optional)">{(id) => <input id={id} maxLength={ROLE_MAX} placeholder="Keep my inbox and calendar in order" value={bot.role} onChange={(e) => setBot({ ...bot, role: e.target.value })} />}</Field>
          </>
        )}
        {step === 4 && (
          <>
            <p className="hint">Optional. Connect only what you want; your Bots ask before they send anything.</p>
            {cards.map((r) => (
              <div key={r.id} className="card row gap ob-card">
                <AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />
                <span className="grow stack"><strong>{r.name}</strong><span className="hint">{CARD_COPY[r.id] ?? r.description}</span></span>
                <button className="btn" onClick={() => connect(r.id, r.state === 'needs_connection')}>{r.state === 'needs_connection' ? 'Connect' : 'Needs attention'}</button>
              </div>
            ))}
            {imessageComingSoon(rows) && (
              <div className="card row gap ob-card">
                <AppIcon icon="" name="iMessage" />
                <span className="grow stack"><strong>iMessage</strong><span className="hint">Read and reply to texts from your Mac.</span></span>
                <button className="btn" disabled>Coming soon</button>
              </div>
            )}
            {[...connected].map((id) => <div key={id} className="hint">✓ {rows.find((r) => r.id === id)?.name ?? id} connected</div>)}
          </>
        )}
        {step === 5 && <PhoneAccess kind="step" onSkip={() => setStep(6)} onNext={() => setStep(6)} />}
        {step === 6 && (
          <>
            <p className="hint">Pick one to see {made.current?.name ?? main.name} work. These only read or draft.</p>
            <div className="ob-chips">{chips.map((c) => <button key={c} className="btn" disabled={busy} onClick={() => void tryPrompt(c)}>{c}</button>)}</div>
            <p className="hint">Getting your Bots' computers ready:</p>
            <SetupChecklist compact />
          </>
        )}
      </div>
    </Modal>
  )
}
