import { useCallback, useEffect, useState } from 'react'
import { api, errText, type AttachmentTranscript } from '../../api'
import { useApp } from '../../context'
import { Banner, Button, EmptyState, Skeleton } from '../../ui'
import { t } from '../../../../shared/i18n'

/** What is said in an attached recording, under its player: the words so far while the server's local speech to text works on it (the finished text while it is made again), else why there are none and the way out. */
export function Transcript({ base }: { base: string }) {
  const { navigate } = useApp()
  const [s, setS] = useState<AttachmentTranscript | null>(null), [err, setErr] = useState<string | null>(null)
  const load = useCallback((start = false) => api.audioTranscript(base, start).then((x) => { setS(x); setErr(null) }).catch((e) => setErr(errText(e))), [base])
  useEffect(() => { void load() }, [load])
  // unavailable: the owner may be downloading the model (with an older text there is nothing to wait for)
  const live = s?.state === 'running' || s?.state === 'waiting' || (s?.state === 'unavailable' && s.text === undefined)
  useEffect(() => { if (!live) return; const i = setInterval(() => void load(), 1500); return () => clearInterval(i) }, [live, load])
  if (err) return <Banner kind="error" onRetry={() => void load()}>{err}</Banner>
  if (!s) return <Skeleton lines={3} />
  const problem = s.state === 'unavailable' ? <Banner kind="warn" retryLabel={t('Open Voice settings')} onRetry={() => navigate('settings:voice#voice.models')}>{s.message}</Banner>
    : s.state === 'failed' ? <Banner kind="error" retryLabel={t('Try again')} onRetry={() => void load(true)}>{s.message}</Banner> : null
  if (problem && s.text === undefined) return problem
  if (s.state === 'none') return <EmptyState title={t('No transcript yet')} desc={t('Made on this computer. The audio is not uploaded.')} action={<Button onClick={() => void load(true)}>{t('Transcribe')}</Button>} />
  const busy = s.state === 'waiting' ? t('Waiting for another recording to finish.') : s.state !== 'running' ? null
    : s.totalMs ? t('Transcribing on this computer: {n}%', { n: Math.min(99, Math.floor(((s.atMs ?? 0) / s.totalMs) * 100)) }) : t('Transcribing on this computer…')
  const top = busy ? <p className="hint pad">{busy}</p> : problem
  if (busy && s.model === undefined) return <>{top}{s.text && <div className="inspect-transcript">{s.text}</div>}</>
  // The text stays until the new one is done, so this needs no confirmation.
  const again = !busy && s.state !== 'failed' && <Button size="sm" onClick={() => void load(true)}>{t('Transcribe again')}</Button>
  if (!s.text) return <>{top}<EmptyState title={t('No speech found in this recording')} desc={t('Speech model: {model}', { model: s.model ?? '' })} action={again} /></>
  return (
    <>
      {top}
      <div className="inspect-bar"><span className="hint">{t('Transcript made on this computer with {model}. Some words may be wrong.', { model: s.model ?? '' })}</span>{again}</div>
      <div className="inspect-transcript">{s.text}</div>
    </>
  )
}
