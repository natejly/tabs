import { ONBOARDING_STEPS, type Agent, type AppRow, type PermsStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { emit, on } from '../../lib/bus'
import { openAppNext } from '../../lib/tour'
import { botStyleOf } from '../../lib/botColor'
import { Banner } from '../../ui'
import { botInput, botNameOk, botPatch, type BotDraft } from './bot'
import { newNotes, parseOwnerNotes, type About } from './profile'
import { nextStep, prevStep, resumeStep, wizardSteps, type Detected, type Step } from './steps'
import { AppsStep, DEFAULT_BOT, PermissionsStep, PhoneStep, TourStep, withNotif } from './WizardSteps'
import { Connect } from './Connect'
import { Crew } from './Crew'
import { DEFAULT_PICKS, offered, startLabel, startReport, toggle } from './starters'
import { Meet } from './Meet'

/** Labels on the top step strip. */
const LABELS: Record<Step, string> = { welcome: 'Welcome', models: 'Model', apps: 'Apps', permissions: 'Permissions', phone: 'iPhone', bot: 'First Bot', tour: 'Tour' }
const allGranted = (s: PermsStatus | null): boolean => !s || (s.mic === 'granted' && s.notifications === 'granted' && s.files === 'granted')

/** First-run wizard for everyone (also reopened from Settings > General and Cmd-K). The server keeps the position; closing pauses, Skip setup (Welcome only) ends it. */
export function Onboarding() {
  const { agents, refreshAgents, navigate, setSwitcherOpen } = useApp()
  const main = agents.find((a) => a.isMain) ?? agents[0]
  const [mode, setMode] = useState<'closed' | 'open' | 'away'>('closed')
  const [step, setStep] = useState<Step>('welcome')
  const [skipped, setSkipped] = useState<Step[]>([])
  const [visible, setVisible] = useState<Step[]>(wizardSteps({}))
  const [about, setAbout] = useState<About>({ name: '', basedIn: '', does: '' })
  const [have, setHave] = useState<string[]>([])
  const [bot, setBot] = useState<BotDraft>(DEFAULT_BOT)
  const [templates, setTemplates] = useState<{ id: string; label: string; description: string }[]>([])
  const made = useRef<Agent | null>(null)
  const birth = useRef(false) // Pebble's birth plays once per setup, not on every Back
  const [sel, setSel] = useState<string[]>(DEFAULT_PICKS)
  const [custom, setCustom] = useState(false)
  const [failed, setFailed] = useState<string[]>([])
  const [rows, setRows] = useState<AppRow[]>([])
  const [perms, setPerms] = useState<PermsStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const persist = useCallback((s: Step, sk: Step[]) => { void api.onboardingProgress({ step: s, skipped: sk }).catch(() => {}) }, [])

  /** Reads what is already set up once, so steps do not vanish under the user mid-wizard. */
  const open = useCallback(async () => {
    made.current = null; birth.current = false; setBot(DEFAULT_BOT); setSel(DEFAULT_PICKS); setCustom(false); setFailed([]); setErr(null)
    const [st, lines, apps, p, ts] = await Promise.all([
      api.onboarding(),
      api.memories(undefined, 'owner').catch(() => []),
      api.apps().catch(() => [] as AppRow[]),
      window.desktop.perms?.status().then(withNotif).catch(() => null) ?? Promise.resolve(null),
      window.desktop.tailscaleIp?.().catch(() => null) ?? Promise.resolve(null), // same signal as the Devices row: an address means Tailscale is signed in
    ])
    const detected: Detected = { models: false, google: false, phone: false, bot: false, ...st.detected, permissions: allGranted(p) }
    if (!ts?.ip) detected.phone = true // nothing to pair over without Tailscale; Settings > Devices still has it
    const vis = wizardSteps(detected)
    const texts = lines.map((l) => l.text)
    setHave(texts); setAbout(parseOwnerNotes(texts)); setRows(apps); setPerms(p); setTemplates(st.templates ?? [])
    setVisible(vis); setSkipped(st.wizardSkipped ?? [])
    const at = resumeStep(st.wizardStep, vis)
    setStep(at); persist(at, st.wizardSkipped ?? [])
    setMode('open')
  }, [persist])

  // Fresh install, or a wizard that was started and not finished.
  useEffect(() => {
    let dead = false
    api.onboarding().then((s) => { if (!dead && s.show) void open().catch(() => {}) }).catch(() => {})
    return () => { dead = true }
  }, [open])
  useEffect(() => on('open-onboarding', () => { void open().catch(notifyError) }), [open])
  useEffect(() => on('resume-setup', () => { void open().catch(notifyError) }), [open])

  // Apps step: pick up a connection finished on the Apps page.
  useEffect(() => {
    if (mode !== 'open' || step !== 'apps') return
    const t = setInterval(() => { api.apps().then(setRows).catch(() => {}) }, 2000)
    return () => clearInterval(t)
  }, [mode, step])

  const onPerms = useCallback((s: PermsStatus) => setPerms(withNotif(s)), [])
  const finish = useCallback((land = true) => {
    setMode('closed')
    void api.completeOnboarding().catch(notifyError)
    if (land) navigate('chat')
  }, [navigate])
  // Next disables itself while saving and the browser drops focus to body; land on the new step's first control.
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = body.current
    if (mode === 'open' && el && !el.closest('[role="dialog"]')?.contains(document.activeElement)) el.querySelector<HTMLElement>('input,select,textarea,button:not(:disabled)')?.focus()
  }, [mode, step])
  const pause = () => setMode('closed') // position is already saved server-side

  const goto = (to: Step | 'done', sk: Step[] = skipped) => {
    if (to === 'done') return finish()
    setSkipped(sk); setStep(to); setErr(null); persist(to, sk)
  }
  const advance = (skip = false) => goto(nextStep(step, visible), skip ? [...new Set([...skipped, step])] : skipped)
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr(null)
    try { await f(); advance() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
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
  const starters = offered(templates)
  const startCrew = async () => {
    if (!sel.length) return advance()
    setBusy(true); setErr(null)
    try {
      const { results } = await api.onboardingTemplates(sel)
      await refreshAgents()
      const r = startReport(results, starters)
      if (r.message) { setSel(r.failed); setFailed(r.failed); setErr(r.message) } else advance() // the Bots that were made stay; only the failed ones remain picked
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => {
    if (mode !== 'open') return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMode('closed') } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [mode])
  const connect = (id: string, go: boolean) => { openAppNext(id, go); setMode('away'); navigate(id === 'google' && go ? 'connect:google' : 'apps') }
  const show = (id: string) => {
    setMode('away')
    if (id === 'palette') setSwitcherOpen(true)
    else navigate(id === 'files' ? 'library' : 'approvals')
  }

  if (mode === 'closed' || !main) return null
  if (mode === 'away') return <button className="btn primary ob-pill" onClick={() => { setMode('open'); navigate('chat') }}>Continue setup</button>

  const nameBad = bot.name.trim() !== '' && !botNameOk(bot.name)
  const customMode = custom || starters.length === 0
  const primary: [string, () => void, boolean] =
    step === 'welcome' ? [newNotes(about, have).length ? 'Save and continue' : 'Continue', saveAbout, busy]
    : step === 'bot' ? (customMode ? [bot.name.trim() ? 'Create Bot' : 'Next', bot.name.trim() ? saveBot : () => advance(), busy || nameBad] : [startLabel(sel.length), startCrew, busy])
    : step === 'tour' ? ['Done', () => finish(), false]
    : ['Next', () => advance(), busy]
  const first = prevStep(step, visible) === null
  const dots = visible.includes(step) ? visible : ONBOARDING_STEPS.filter((x) => x === step || visible.includes(x))

  return (
    <div className="ob-shell bot-scope" role="dialog" aria-modal="true" aria-label="Setup" style={botStyleOf()}
      onKeyDown={(e) => { if (e.key === 'Enter' && step === 'welcome' && !primary[2] && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); primary[1]() } }}>
      <header className="ob-top">
        <span className="ob-brand">Boathouse</span>
        <span className="grow" />
        <div className="ob-strip" role="img" aria-label={`Setup step ${dots.indexOf(step) + 1} of ${dots.length}: ${LABELS[step]}`}>
          {dots.map((n) => <span key={n} className={n === step ? 'on' : undefined}>{LABELS[n]}</span>)}
        </div>
        {step === 'welcome' && <button className="btn ghost" onClick={() => finish(false)}>Skip setup</button>}
        <button className="btn ghost icon" onClick={pause} aria-label="Close setup">×</button>
      </header>
      <main className="ob-main" ref={body}>
        {err && <div className="ob-err"><Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner></div>}
        {step === 'welcome' && <Meet about={about} set={setAbout} seen={birth} />}
        {step === 'models' && <Connect />}
        {step === 'apps' && <AppsStep rows={rows} connect={connect} />}
        {step === 'permissions' && <PermissionsStep status={perms} onStatus={onPerms} />}
        {step === 'phone' && <PhoneStep />}
        {step === 'bot' && <Crew starters={starters} sel={sel} toggle={(id) => { setSel((c) => toggle(c, id)); setFailed((f) => f.filter((x) => x !== id)) }} custom={customMode} bot={bot} set={setBot} made={made.current?.name ?? null} failed={failed} />}
        {step === 'tour' && <TourStep show={show} />}
      </main>
      <footer className="ob-foot">
        <button className="btn ob-btn" onClick={() => { const p = prevStep(step, visible); if (p) goto(p) }} disabled={first || busy}>Back</button>
        <span className="ob-dots" role="img" aria-label={`Step ${dots.indexOf(step) + 1} of ${dots.length}`}>{dots.map((n) => <i key={n} className={n === step ? 'on' : ''} />)}</span>
        {step === 'bot' && starters.length > 0 && <button className="btn ghost ob-btn" onClick={() => setCustom(!custom)} disabled={busy}>{custom ? 'Back to starters' : 'Build my own'}</button>}
        {step !== 'tour' && <button className="btn ghost ob-btn" onClick={() => advance(true)} disabled={busy}>Skip step</button>}
        <button className="btn primary ob-btn" onClick={primary[1]} disabled={primary[2]}>{primary[0]}</button>
      </footer>
    </div>
  )
}
