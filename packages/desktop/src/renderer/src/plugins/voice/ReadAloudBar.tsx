import { useEffect, useMemo, useState } from 'react'
import { forPlatform } from '../../../../shared/platformWords'
import { readVoices, seekTo, setRate, setVoice, skip, stop, togglePause, useReadState } from '../../lib/readAloud'
import { READ_RATES, rateLabel } from '../../lib/readAloudText'
import { Button, Select } from '../../ui'
import { t } from '../../../../shared/i18n'
import './talk.css'

/** Words around the current one: the word being read is marked, so the player shows it even when the reply is off screen. */
function Context({ text, at, end }: { text: string; at: number; end: number }) {
  const from = Math.max(0, text.lastIndexOf(' ', Math.max(0, at - 40)) + 1)
  const to = text.indexOf(' ', Math.min(text.length, end + 40))
  return <>{from > 0 && '… '}{text.slice(from, at)}<mark>{text.slice(at, end)}</mark>{text.slice(end, to < 0 ? undefined : to)}{to >= 0 && ' …'}</>
}

/** The read aloud player: play or pause, back and forward a sentence, a seek bar, speed, the voice (this Mac's local voices first), Stop. Shown while a reply is being read. */
export function ReadAloudBar() {
  const s = useReadState()
  const [, bump] = useState(0)
  useEffect(() => { // voices load after first use
    if (!('speechSynthesis' in window)) return
    const f = () => bump((n) => n + 1)
    window.speechSynthesis.addEventListener?.('voiceschanged', f)
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', f)
  }, [])
  const voices = readVoices()
  const options = useMemo(() => [
    { value: '', label: t('System default') },
    ...voices.filter((v) => v.local).map((v) => ({ value: v.name, label: `${v.name} (${v.lang})`, group: forPlatform('On this Mac') })),
    ...voices.filter((v) => !v.local).map((v) => ({ value: v.name, label: `${v.name} (${v.lang})`, group: 'Online voices' })),
  ], [voices.length]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.id) return null
  const timed = s.timings === 'yes'
  return (
    <div className="aloud g-panel" role="region" aria-label={t('Read aloud')}>
      <div className="aloud-row">
        <Button size="sm" variant="ghost" icon="arrowLeft" aria-label={t('Back a sentence')} tip="Back a sentence" disabled={!timed} onClick={() => skip(-1)} />
        <Button size="sm" icon={s.status === 'playing' ? 'pause' : 'play'} aria-label={s.status === 'playing' ? t('Pause') : t('Play')} onClick={togglePause} />
        <Button size="sm" variant="ghost" icon="arrowRight" aria-label={t('Forward a sentence')} tip="Forward a sentence" disabled={!timed} onClick={() => skip(1)} />
        <input className="aloud-seek" type="range" min={0} max={Math.max(1, s.text.length - 1)} value={s.at} aria-label={t('Position in the reply')} disabled={!timed}
          onChange={(e) => seekTo(Number(e.target.value))} />
        <Select label={t('Speed')} value={String(s.rate)} options={READ_RATES.map((r) => ({ value: String(r), label: rateLabel(r) }))} onChange={(v) => setRate(Number(v))} className="aloud-sel" />
        <Select label={t('Voice')} value={s.voice} options={options} onChange={setVoice} className="aloud-voice" />
        <Button size="sm" variant="ghost" icon="stop" aria-label={t('Stop reading')} tip="Stop reading" onClick={stop} />
      </div>
      <div className="aloud-line" role="status" aria-live="off">
        {timed ? <Context text={s.text} at={s.at} end={s.end} /> : s.timings === 'no' ? <span className="hint">{t('{voiceLabel} sends no word timings, so there is no highlight. Pick a voice from "On this Mac" to follow along.', { voiceLabel: s.voiceLabel })}</span> : <span className="hint">{t('Starting…')}</span>}
      </div>
    </div>
  )
}
