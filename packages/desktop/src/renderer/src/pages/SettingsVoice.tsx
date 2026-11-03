import { DEFAULT_QUICK_CHECKS, DEFAULT_VOICE_SETTINGS, MAX_WPM, MIN_WPM, QUICK_CHECK_MODELS, type LocalWhisperStatus, type MicStatus, type VoiceEngineChoice, type VoiceInfo, type VoiceModelMode, type VoiceSettings } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, voiceInfo } from '../api'
import { acceleratorFrom, prettyAccelerator } from '../lib/accelerator'
import { dictateLabel } from '../lib/dictateHold'
import { speak, stopSpeaking } from '../lib/speaker'
import { useVoiceSettings, vd } from '../lib/voiceApi'
import { ModelPicker } from '../components/ModelPicker'
import { groupQuick, useProviders } from '../components/ModelSelect'
import { TranscriberFields } from '../components/TranscriberFields'
import { LocalFallbackHint } from '../components/LocalFallbacks'
import { Switch } from '../ui'
import { useApp } from '../context'
import { SettingRow } from './settingRow'
import type { Save } from './common'


/** Cheap yes/no helper. The model picker is Dev mode only. */
export function QuickChecks({ save, part }: { save: Save; part: 'switch' | 'model' }) {
  const { settings } = useApp()
  const { list } = useProviders()
  const q = settings.quickChecks ?? DEFAULT_QUICK_CHECKS
  const [localOk, setLocalOk] = useState(false)
  useEffect(() => {
    if (part !== 'model') return
    api.localRuntimes().then((r) => setLocalOk(r.runtimes.some((x) => x.id === r.active && x.logprobs && (x.running || (x.id === 'llama' && x.installed))))).catch(() => setLocalOk(false))
  }, [part])
  const planIds = new Set((list ?? []).flatMap((p) => p.models.filter((m) => m.pays === 'plan').map((m) => m.id)))
  if (part === 'switch') {
    return (
      <>
      <SettingRow label="Quick checks" desc="A cheaper model answers simple checks.">
        <Switch checked={q.enabled} label="Quick checks" onChange={(v) => void save({ quickChecks: { ...q, enabled: v } })} />
      </SettingRow>
      <LocalFallbackHint feature="quick-checks" />
      </>
    )
  }
  return (
    <SettingRow label="Quick check model">
      {(id) => <ModelPicker id={id} label="Quick check model" value={q.model} options={[]} groups={groupQuick(QUICK_CHECK_MODELS, planIds, localOk)} onChange={(model) => void save({ quickChecks: { ...q, model } })} />}
    </SettingRow>
  )
}



export { ShortcutField } from './ShortcutField'
export { VoiceAdvanced, VoiceSection } from '../plugins/voice/SettingsVoice'
