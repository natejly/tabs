import type { MicStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { SettingRow } from '../../pages/settingRow'
import { vd } from './voiceApi'
import { Button } from '../../ui'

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
          {mic === 'not-determined' && <Button onClick={() => void vd().askMic().then(refresh)} size="sm">Allow</Button>}
          {mic === 'denied' && <Button onClick={() => void vd().openMicSettings()} size="sm">Open Settings</Button>}
        </>
      </SettingRow>
      <SettingRow label="Accessibility" desc="To type into other apps and control windows.">
        <>
          {badge(ax)}
          {ax !== true && <Button type="button" aria-label="Open Accessibility settings" onClick={() => void (window.desktop.commands ?? window.desktop.dictation)?.openAccessibility()} size="sm">Allow</Button>}
        </>
      </SettingRow>
      <SettingRow label="Input Monitoring" desc="To notice the fn key.">
        <>
          {badge(input === null ? null : input === 'fn')}
          {input === 'shortcut' && <Button type="button" onClick={() => void vd().openInputSettings?.()} size="sm">Allow</Button>}
        </>
      </SettingRow>
    </>
  )
}
