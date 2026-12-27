import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { notifyError, useApp } from '../../context'
import { emit, on } from '../../lib/bus'
import { Button } from '../../ui'
import { useDismiss, useFocusTrap } from '../../ui/hooks'
import { Crewmate } from '../crewmate'
import { Icon } from '../icons'
import { useSetupSections } from '../PluginSurfaces'
import { isAgentId, type AgentId } from './agentSetupLogic'
import { AgentsSection } from './AgentsSection'
import { FACES } from './faces'
import { SECTIONS } from './sections'
import type { SetupSection } from './sections/types'
import { mergeSections } from './setupRows'
import { isStep, type Step } from './steps'
import { t } from '../../../../shared/i18n'
import './firstrun.css'
import './sections/sections.css'

/** What `open-onboarding` may carry: the section to open, and an agent whose setup starts. */
interface OpenAt { step?: Step; agent?: string }
interface Opened { at: Step; agent?: AgentId; firstRun: boolean; n: number }

/** Plugin rows, plus an e2e's own (the flag and the list exist only in a test page). */
function useRows(): SetupSection[] {
  const plugins = useSetupSections()
  let test: SetupSection[] = []
  try { if (localStorage.getItem('__e2e_test')) test = (window as unknown as { __setupRows?: SetupSection[] }).__setupRows ?? [] } catch { /* no storage */ }
  return mergeSections(SECTIONS, [...plugins, ...test])
}

/**
 * The setup page: agents, then one quiet row per section, on one page. The server keeps which section is open, so quitting resumes there;
 * it shows on a fresh data root and from Settings, never on its own for an existing install (plugins/onboarding/state.ts).
 */
export function Onboarding() {
  const [opened, setOpened] = useState<Opened | null>(null)
  const count = useRef(0)
  // Opened from Settings: that is a dialog over the app, and setup is a page of the app, so Settings steps aside and comes back after.
  const { view, setView } = useApp()
  const at = useRef(view), back = useRef(false)
  at.current = view
  const load = useCallback(async (d?: OpenAt) => {
    const st = await api.onboarding()
    const agent = isAgentId(d?.agent) ? d.agent : undefined
    setOpened({ at: d?.step ?? (agent ? 'model' : st.wizardStep), agent, firstRun: st.show && at.current !== 'settings', n: ++count.current })
  }, [])
  useEffect(() => {
    let dead = false
    api.onboarding().then((s) => { if (!dead && s.show) void load().catch(() => {}) }).catch(() => {})
    return () => { dead = true }
  }, [load])
  useEffect(() => on('open-onboarding', (d) => { void load(d as OpenAt | undefined).then(() => { if (at.current === 'settings') { back.current = true; setView('chat') } }).catch(notifyError) }), [load, setView])
  useEffect(() => on('resume-setup', () => { void load().catch(notifyError) }), [load])
  return opened ? <SetupPage key={opened.n} opened={opened} close={(stay) => { setOpened(null); if (back.current && !stay) setView('settings'); back.current = false }} /> : null
}

function SetupPage({ opened, close }: { opened: Opened; close(/** Something else takes the view: do not go back to Settings. */ stay: boolean): void }) {
  const { agents, refreshAgents, navigate } = useApp()
  const main = agents.find((a) => a.isMain) ?? agents[0]
  const rows = useRows()
  const [open, setOpen] = useState<string>(() => (opened.at === 'welcome' || opened.at === 'model' ? '' : opened.at))
  const [ready, setReady] = useState(0)
  const shell = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  useFocusTrap(shell, { active: true, initialFocus: shell })

  // Only the named sections are saved: the server refuses a plugin's own id.
  const save = (id: string) => { const step = id || 'welcome'; if (isStep(step)) void api.onboardingProgress({ step }).catch(() => {}) }
  const toggle = (id: string) => { setOpen(id); save(id) }

  const leave = useCallback(async (start: boolean) => {
    if (leaving.current) return
    leaving.current = true
    try {
      await api.completeOnboarding()
      close(start); emit('setup-closed')
      await refreshAgents().catch(() => {})
      if ((start || opened.firstRun) && main) navigate(`chat:${main.id}`)
      if (start) for (const s of rows) { if (ready) await s.onStart?.(); else s.onStartUnready?.() }
    } catch (e) { notifyError(e) } finally { leaving.current = false }
  }, [close, main, navigate, opened.firstRun, ready, refreshAgents, rows])

  // Esc leaves like any dialog. Its own layer: it sits above Settings when reopened from there, and a menu or dialog above it takes the key first.
  useDismiss({ active: true, onDismiss: () => void leave(false), inside: [shell], outside: false, escape: 'not-in-fields' })

  /** Out of the way without finishing: another page holds the next thing to do. */
  const away = useCallback((to?: string) => { close(!!to); emit('setup-closed'); if (to) navigate(to) }, [close, navigate])

  return (
    <div ref={shell} className="setup-shell" role="dialog" aria-modal="true" aria-label={t('Setup')} tabIndex={-1}>
      <header className="setup-top" />
      <main className="setup-main">
        <div className="setup-page">
          <div className="setup-head">
            <div className="setup-trio" aria-hidden="true">{FACES.slice(0, 3).map((f) => <Crewmate key={f.k} shape={f.shape} color={f.color} mood="idle" size={40} seed={f.seed} />)}</div>
            <h1>{ready ? t('You’re ready to start') : t('Welcome to Tabs')}</h1>
            <p>{ready ? t('Set up more now, or later from Settings.') : t('Set up one agent to start. The rest can wait.')}</p>
          </div>
          <AgentsSection agent={opened.agent} onReady={setReady} onSettings={() => away('settings:models')} />
          <ul className="setup-list" aria-label={t('More to set up')}>
            {rows.map((s) => <SectionRow key={s.id} section={s} open={open === s.id} ready={ready > 0} onOpen={(on) => toggle(on ? s.id : '')} onLeave={() => away()} />)}
          </ul>
        </div>
      </main>
      <footer className="setup-foot">
        {!ready && <Button variant="ghost" size="sm" onClick={() => void leave(true)}>{t('Start without an agent')}</Button>}
        <Button variant="primary" disabled={!ready} onClick={() => void leave(true)}>{t('Start')}</Button>
      </footer>
    </div>
  )
}

function SectionRow({ section, open, ready, onOpen, onLeave }: { section: SetupSection; open: boolean; ready: boolean; onOpen(on: boolean): void; onLeave(): void }) {
  const status = section.useStatus()
  const el = useRef<HTMLLIElement>(null)
  const toggle = useRef<HTMLDivElement>(null)
  const locked = !!section.needsAgent && !ready
  const shown = open && !locked && !status.hidden
  useEffect(() => { if (shown) el.current?.scrollIntoView({ block: 'nearest' }) }, [shown])
  if (status.hidden) return null
  const { Body } = section
  return (
    <li ref={el} className={`setup-item${locked ? ' locked' : ''}`} data-section={section.id}>
      <div className="setup-line" ref={toggle}>
        <div className="setup-line-text">
          <strong>{section.title()}</strong>
          <span>{locked ? t('Set up an agent first.') : status.text || section.desc()}</span>
        </div>
        {status.done && !locked && <span className="setup-check" role="img" aria-label={t('Done')}><Icon name="check" size={16} /></span>}
        <Button size="sm" variant={shown ? 'ghost' : 'secondary'} disabled={locked} aria-expanded={shown} aria-label={`${shown ? t('Close') : section.action()}: ${section.title()}`} onClick={() => onOpen(!open)}>{shown ? t('Close') : section.action()}</Button>
      </div>
      {shown && (
        <div className="setup-body" role="region" aria-label={section.title()}>
          <Body onDone={() => { onOpen(false); toggle.current?.querySelector('button')?.focus() }} onLeave={onLeave} />
        </div>
      )}
    </li>
  )
}
