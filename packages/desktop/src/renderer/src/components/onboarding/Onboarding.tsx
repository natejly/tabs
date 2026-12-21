import { ONBOARDING_STEPS } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { notifyError, useApp } from '../../context'
import { emit, on } from '../../lib/bus'
import { hasOpenLayer } from '../../ui/hooks'
import { BringBrowser } from './BringBrowser'
import { Connect } from './Connect'
import { ConnectApps } from './ConnectApps'
import { MeetBot } from './MeetBot'
import { nextStep, stepNumber, stepText, withSkipped, type Step } from './steps'
import { Welcome } from './Welcome'
import { t } from '../../../../shared/i18n'
import './firstrun.css'

/**
 * First run: five skippable screens (Welcome, Connect a model, Bring your browser, Connect your apps, Meet your first Bot). The server keeps the position, so quitting resumes at the same step;
 * it shows on a fresh data root and after Settings, "Run setup again", never for an existing install (plugins/onboarding/state.ts).
 */
export function Onboarding() {
  const { agents, refreshAgents, navigate } = useApp()
  const main = agents.find((a) => a.isMain) ?? agents[0]
  const [shown, setShown] = useState(false)
  const [step, setStep] = useState<Step>('welcome')
  const skipped = useRef<Step[]>([])
  const body = useRef<HTMLDivElement>(null)

  const load = useCallback(async (at?: Step) => {
    const st = await api.onboarding()
    skipped.current = st.wizardSkipped; setStep(at ?? st.wizardStep); setShown(true)
  }, [])
  useEffect(() => {
    let dead = false
    api.onboarding().then((s) => { if (!dead && s.show) void load().catch(() => {}) }).catch(() => {})
    return () => { dead = true }
  }, [load])
  useEffect(() => on('open-onboarding', (d) => { void load((d as { step?: Step } | undefined)?.step).catch(notifyError) }), [load])
  useEffect(() => on('resume-setup', () => { void load().catch(notifyError) }), [load])

  const finish = useCallback(async (text?: string) => {
    await api.completeOnboarding()
    setShown(false); emit('setup-closed')
    await refreshAgents().catch(() => {})
    if (main) navigate(`chat:${main.id}`)
    if (text && main) await api.sendPrompt(main.id, text).catch(notifyError)
  }, [main, navigate, refreshAgents])
  const go = (to: Step | 'done', skip = false) => {
    if (to === 'done') return void finish().catch(notifyError)
    const sk = skip ? withSkipped(skipped.current, step) : skipped.current
    skipped.current = sk; setStep(to)
    void api.onboardingProgress({ step: to, skipped: sk }).catch(() => {})
  }
  const next = (skip = false) => go(nextStep(step), skip)
  // A step's first control takes focus when the step changes.
  useEffect(() => { if (shown) body.current?.querySelector<HTMLElement>('input,select,textarea,button:not(:disabled)')?.focus() }, [shown, step])

  // Esc closes Setup like any dialog: the same as "Skip setup" (a menu or dialog above it takes the key first).
  useEffect(() => {
    if (!shown) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOpenLayer()) return
      e.preventDefault(); void finish().catch(notifyError)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [shown, finish])

  if (!shown || !main) return null
  return (
    <div className="setup-shell" role="dialog" aria-modal="true" aria-label={t('Setup')}>
      <header className="setup-top">
        <div className="setup-steps">
          <div role="img" aria-label={stepText(step)} className="setup-dots">{ONBOARDING_STEPS.map((s) => <span key={s} className={stepNumber(s) <= stepNumber(step) ? 'on' : undefined} />)}</div>
          <span className="setup-note">{stepText(step)}</span>
        </div>
        <button type="button" className="setup-quiet" onClick={() => void finish().catch(notifyError)}>{t('Skip setup')}</button>
      </header>
      <main className="setup-main" ref={body}>
        {step === 'welcome' && <Welcome onNext={() => next()} />}
        {step === 'model' && <Connect onNext={() => next()} onLater={() => next(true)} onOpenSettings={() => { setShown(false); navigate('settings:models') }} />}
        {step === 'browser' && <BringBrowser onNext={() => next()} />}
        {step === 'apps' && <ConnectApps onNext={() => next()} onLater={() => next(true)} onOpenApp={(id) => { setShown(false); navigate(`connect:${id}`) }} />}
        {step === 'bot' && <MeetBot bot={main} onDone={finish} />}
      </main>
    </div>
  )
}
