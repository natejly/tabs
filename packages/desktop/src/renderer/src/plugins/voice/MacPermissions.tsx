import type { MicStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { SettingRow } from '../../pages/settingRow'
import { vd } from './voiceApi'

const MIC_LABEL: Record<MicStatus, string> = { granted: 'Allowed', denied: 'Not allowed', 'not-determined': 'Not asked', restricted: 'Blocked by your Mac' }

/** The macOS permissions voice, Dictate anywhere and Instant commands share: one block instead of three rows spread over the page. */
export function MacPermissions() {
  const [mic, setMic] = useState<MicStatus | null>(null)
  const [ax, setAx] = useState<boolean | null>(null)
  const [input, setInput] = useState<'fn' | 'shortcut' | null>(null)
  const refresh = useCallback(() => {
    vd().micStatus().then(setMic).catch(() => {})
    window.desktop.commands?.status().then((r) => setAx(r.accessibility)).catch(() => {})
    vd().pttMode?.().then(setInput).catch(() => {})
  }, [])
  useEffect(() => { refresh(); window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh) }, [refresh])
  const badge = (ok: boolean | null, text?: string) => ok === null ? null : <span className={`badge ${ok ? 'ok' : ''}`}>{text ?? (ok ? 'Allowed' : 'Not allowed')}</span>
  return (
    <>
      <p className="hint">macOS asks for these once. They are only used for the features above.</p>
      <SettingRow setting="voice.mic" label="Microphone" desc="For dictation and the wake word.">
        <>
          {mic && badge(mic === 'granted', MIC_LABEL[mic])}
          {mic === 'not-determined' && <button className="btn sm" onClick={() => void vd().askMic().then(refresh)}>Allow</button>}
          {mic === 'denied' && <button className="btn sm" onClick={() => void vd().openMicSettings()}>Open Settings</button>}
        </>
      </SettingRow>
      <SettingRow label="Accessibility" desc="To type into other apps and control windows.">
        <>
          {badge(ax)}
          {ax !== true && <button type="button" className="btn sm" aria-label="Open Accessibility settings" onClick={() => void (window.desktop.commands ?? window.desktop.dictation)?.openAccessibility()}>Allow</button>}
        </>
      </SettingRow>
      <SettingRow label="Input Monitoring" desc="To notice the fn key.">
        <>
          {badge(input === null ? null : input === 'fn')}
          {input === 'shortcut' && <button type="button" className="btn sm" onClick={() => void vd().openInputSettings?.()}>Allow</button>}
        </>
      </SettingRow>
    </>
  )
}
