import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { emit, on } from '../lib/bus'
import { Icon } from '../components/icons'
import { connectableApps } from '../components/onboarding/appsList'
import type { Step } from '../components/onboarding/steps'
import { CodingAgents } from '../components/onboarding/CodingAgents'
import { Button } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

const ROWS: { step: Step; label: string; todo: string; done: string }[] = [
  { step: 'model', get label() { return t('Connect a model') }, todo: 'Bots need a model to reply.', done: 'A model is connected.' },
  { step: 'browser', get label() { return t('Import from Chrome') }, todo: 'Bring your sign-ins so Bots can use your sites.', done: 'Imported from Chrome.' },
  { step: 'apps', get label() { return t('Connect your apps') }, todo: 'Google, Messages, phone alerts and coding engines. All optional.', done: 'An app is connected.' },
  { step: 'bot', get label() { return t('Set up your Bot') }, todo: 'Pick a name and face, then say hello.', done: 'You have set up a Bot.' },
]

/** The first-run checklist, kept in Settings. A row reopens that onboarding step (components/onboarding/Onboarding.tsx); nothing here imports or connects anything itself. */
export function GetStarted() {
  const { agents } = useApp()
  const [model, setModel] = useState(false)
  const [chrome, setChrome] = useState(false)
  const [apps, setApps] = useState(false)
  const [agentsOpen, setAgentsOpen] = useState(false)
  const load = useCallback(() => {
    api.onboarding().then((s) => setModel(s.detected.models)).catch(() => {})
    api.apps().then((r) => setApps(connectableApps(r).some((a) => a.state === 'ready'))).catch(() => {})
    window.desktop?.chromeOwner?.status().then((s) => setChrome(s.importedAt > 0 || s.cookies > 0)).catch(() => {}) // the saved import's counts only, never Chrome itself
  }, [])
  useEffect(load, [load])
  useEffect(() => on('setup-closed', load), [load])
  const done: Record<Step, boolean> = { welcome: false, model, browser: chrome, apps, bot: agents.some((a) => a.kind === 'bot' && (!a.isMain || a.name !== 'Tabby' || a.avatarBy === 'owner')) } // the setup step names the main Bot, so a new name or face counts as well as a second Bot
  return (
    <Sec title={t('Get started')} actions={<Button size="sm" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>{t('Run setup again')}</Button>}>
      {ROWS.map((r) => (
        <SettingRow key={r.step} setting={r.step === 'model' ? 'general.setup' : undefined} label={r.label} desc={done[r.step] ? r.done : r.todo}>
          {done[r.step] && <span role="img" aria-label={t('Done')} style={{ display: 'inline-flex', color: 'var(--ok)' }}><Icon name="check" size={16} /></span>}
          <Button size="sm" aria-label={`${r.label}${done[r.step] ? ', done' : ''}`} onClick={() => emit('open-onboarding', { step: r.step })}>{done[r.step] ? t('Open again') : t('Open')}</Button>
        </SettingRow>
      ))}
      <SettingRow label={t('Coding agents')} desc={t('Install and sign in to Claude Code and Codex, one numbered step at a time, or set them all up. Unverified without real accounts.')}>
        <Button size="sm" onClick={() => setAgentsOpen(true)}>{t('Set up')}</Button>
      </SettingRow>
      {agentsOpen && <CodingAgents onClose={() => setAgentsOpen(false)} />}
    </Sec>
  )
}
