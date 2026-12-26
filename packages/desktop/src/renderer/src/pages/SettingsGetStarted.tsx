import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { emit, on } from '../lib/bus'
import { Icon } from '../components/icons'
import { useSetupSections } from '../components/PluginSurfaces'
import { SECTIONS } from '../components/onboarding/sections'
import type { SetupSection } from '../components/onboarding/sections/types'
import { mergeSections } from '../components/onboarding/setupRows'
import { Button } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

/** The setup page's parts, kept in Settings. A row reopens the page there (components/onboarding/Onboarding.tsx); nothing here sets anything up itself. */
export function GetStarted() {
  const [model, setModel] = useState(false)
  const plugins = useSetupSections()
  const load = useCallback(() => { api.onboarding().then((s) => setModel(s.detected.models)).catch(() => {}) }, [])
  useEffect(load, [load])
  useEffect(() => on('setup-closed', load), [load])
  return (
    <Sec title={t('Get started')} actions={<Button size="sm" onClick={() => void api.resetOnboarding().then(() => emit('open-onboarding')).catch(notifyError)}>{t('Run setup again')}</Button>}>
      <Row setting="general.setup" id="model" label={t('Agents')} desc={model ? t('A model is connected.') : t('Bots need a model to reply.')} done={model} />
      {mergeSections(SECTIONS, plugins).map((s) => <SectionRow key={s.id} section={s} />)}
    </Sec>
  )
}

function SectionRow({ section }: { section: SetupSection }) {
  const st = section.useStatus()
  return st.hidden ? null : <Row id={section.id} label={section.title()} desc={st.text || section.desc()} done={st.done} />
}

function Row({ id, label, desc, done, setting }: { id: string; label: string; desc: string; done: boolean; setting?: string }) {
  return (
    <SettingRow setting={setting} label={label} desc={desc}>
      {done && <span role="img" aria-label={t('Done')} style={{ display: 'inline-flex', color: 'var(--ok)' }}><Icon name="check" size={16} /></span>}
      <Button size="sm" aria-label={`${label}${done ? ', done' : ''}`} onClick={() => emit('open-onboarding', { step: id })}>{done ? t('Open again') : t('Open')}</Button>
    </SettingRow>
  )
}
