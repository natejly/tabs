import type { TranscriptionInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText, installWhisper, setWhisperModel, transcriptionLocal } from '../api'
import { Field, Button } from '../ui'
import { t } from '../../../shared/i18n'

/** The Transcription engine select and, for local whisper, install / Model size / download progress. Used on the Meetings page. */
export function TranscriberFields({ info, setInfo, refresh, hideSelect = false, hideModel = false, setting }: { /** Registry id: marks the first row it renders. */ setting?: string; info: TranscriptionInfo | null; setInfo: (f: (i: TranscriptionInfo | null) => TranscriptionInfo | null) => void; refresh(): void; hideSelect?: boolean; /** The Voice page lists models itself. */ hideModel?: boolean }) {
  const [err, setErr] = useState<string | null>(null)
  const local = info?.local
  const working = !!(local?.installing || local?.download)
  // Poll the local engine while it installs or downloads (every 1 s), then refresh the whole panel once.
  useEffect(() => {
    if (!working) return
    const t = setInterval(() => { transcriptionLocal().then((l) => { setInfo((i) => (i ? { ...i, local: l } : i)); if (!l.installing && !l.download) refresh() }).catch(() => {}) }, 1000)
    return () => clearInterval(t)
  }, [working, refresh, setInfo])
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn() } catch (e) { setErr(errText(e)) } refresh() }
  return (
    <>
      {!hideSelect && <Field setting={setting} label={t('Transcription')}>
        {(id) => (
          <select id={id} value={info?.transcriber.chosen ?? 'openai'} onChange={(e) => void act(() => api.setCapability('transcriber', e.target.value))}>
            <option value="local" disabled={!local?.ready && info?.transcriber.chosen !== 'local'}>{t('Local (whisper.cpp){v0}', { v0: local?.ready ? '' : ' - not set up' })}</option>
            <option value="openai" disabled={!info?.transcriber.openaiReady && info?.transcriber.chosen !== 'openai'}>{t('OpenAI{v0}', { v0: info?.transcriber.openaiReady ? '' : ' - needs an OpenAI key' })}</option>
          </select>
        )}
      </Field>}
      {local && !local.binary && (
        <div className="field" data-setting={setting}>
          {local.direct
            ? <div className="row gap"><Button disabled={local.installing} loading={local.installing} onClick={() => void act(installWhisper)} size="sm">{local.installing ? t('Installing…') : t('Install')}</Button><span className="hint">{t('Downloads whisper.cpp (about 10 MB) and the speech model, then dictation works on this computer.')}</span>
                {local.download && <progress className="grow" max={local.download.total ?? undefined} value={local.download.total ? local.download.received : undefined} />}</div>
            : local.brew
            ? <div className="row gap"><Button disabled={local.installing} loading={local.installing} onClick={() => void act(installWhisper)} size="sm">{local.installing ? t('Installing…') : t('Install with Homebrew')}</Button><span className="hint">{t('Installs whisper.cpp for local transcription.')}</span></div>
            : <span className="hint">{t('Local transcription needs whisper.cpp: run')} <code>brew install whisper-cpp</code> {t('in Terminal.')}</span>}
          {local.error && <div className="error-text" role="alert">{errText(local.error)}</div>}
        </div>
      )}
      {local?.binary && !hideModel && (
        <Field setting={setting} label={t('Model size')} error={local.error}>
          {(id) => (
            <>
              <select id={id} value={local.model} disabled={!!local.download} onChange={(e) => void act(() => setWhisperModel(e.target.value))}>
                {local.models.map((m) => <option key={m.id} value={m.id}>{t('{label} ({mb} MB){v2}', { label: m.label, mb: m.mb, v2: m.ready ? ' - downloaded' : '' })}</option>)}
              </select>
              {!local.ready && !local.download && <Button onClick={() => void act(() => setWhisperModel(local.model))} size="sm">{t('Download')}</Button>}
              {local.download && <div className="row gap"><progress className="grow" max={local.download.total ?? undefined} value={local.download.total ? local.download.received : undefined} /><span className="hint">{t('{v0}{v1} MB', { v0: Math.round(local.download.received / 1e6), v1: local.download.total ? ` / ${Math.round(local.download.total / 1e6)}` : '' })}</span></div>}
            </>
          )}
        </Field>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
