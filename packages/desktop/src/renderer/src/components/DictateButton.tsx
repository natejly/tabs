import { useEffect } from 'react'
import { emit, on } from '../lib/bus'
import { dictateLabel, insertAt, useDictation } from '../lib/dictation'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { Button, Tip } from '../ui'
import { t } from '../../../shared/i18n'
import './dictate.css'

/** Whether the Voice plugin is on, i.e. whether message boxes offer dictation. */
export const useDictationOn = (): boolean => useDesktopPlugins().enabled.includes('voice')

/** Puts dictated words at the caret of the box `target` owns. `apply` sets the box's text and caret. */
export function useDictateInsert(target: string, area: { current: Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd' | 'focus'> | null }, apply: (value: string, caret: number) => void): void {
  useEffect(() => on('dictate-insert', (d) => {
    const r = d as { agentId: string; text: string }
    const el = area.current
    if (r.agentId !== target || !el) return
    const { value, caret } = insertAt(el.value, el.selectionStart, el.selectionEnd, r.text)
    apply(value, caret); el.focus()
  }), [target]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The mic: starts and stops a recording for the box `target` names. */
export function DictateButton({ target, className = '', disabled }: { target: string; className?: string; disabled?: boolean }) {
  const { recording } = useDictation(target)
  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  return (
    <Tip label={recording ? t('Stop and insert the words') : `Dictate (${dictateLabel(mac)})`} side="top">
      <Button variant="ghost" size="sm" icon="mic" className={`dictate-mic ${className}${recording ? ' on' : ''}`} aria-label={recording ? t('Stop dictation') : t('Dictate')} aria-pressed={recording} disabled={disabled} onClick={() => emit('dictate-toggle', target)} />
    </Tip>
  )
}

/** "Listening" with the rolling words while the box `target` records. */
export function DictateStatus({ target }: { target: string }) {
  const { recording, partial } = useDictation(target)
  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  if (!recording) return null
  return <div className="dictate-bar" role="status" aria-label={t('Recording')}><span className="dictate-dot" aria-hidden="true" /><span>{`Listening · ${mac ? '⌘D' : 'Ctrl+D'} to insert · Esc to discard`}</span>{partial && <span className="dictate-partial">{partial}</span>}</div>
}
