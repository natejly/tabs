import type { LocalWhisperStatus, TranscriptionInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText, installWhisper, transcriptionLocal } from '../api'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** Why the last speech-model download failed. Only once whisper itself is there (TranscriberFields says it until then), and gone as soon as the model in use is on disk. */
export const modelError = (l: LocalWhisperStatus | undefined): string | undefined => (l?.binary && !l.ready ? l.error : undefined)

/** Install local whisper, with the download's progress. Shown only until it is installed; the engine and the model are picked on Settings > Voice. */
export function TranscriberFields({ info, setInfo, refresh }: { info: TranscriptionInfo | null; setInfo: (f: (i: TranscriptionInfo | null) => TranscriptionInfo | null) => void; refresh(): void }) {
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
      {local && !local.binary && (
        <div className="field">
          {local.direct
            ? <div className="row gap"><Button disabled={local.installing} loading={local.installing} onClick={() => void act(installWhisper)} size="sm">{local.installing ? t('Installing…') : t('Install')}</Button><span className="hint">{t('Downloads whisper.cpp (about 10 MB) and the speech model, then dictation works on this computer.')}</span>
                {local.download && <progress className="grow" max={local.download.total ?? undefined} value={local.download.total ? local.download.received : undefined} />}</div>
            : local.brew
            ? <div className="row gap"><Button disabled={local.installing} loading={local.installing} onClick={() => void act(installWhisper)} size="sm">{local.installing ? t('Installing…') : t('Install with Homebrew')}</Button><span className="hint">{t('Installs whisper.cpp for local transcription.')}</span></div>
            : <span className="hint">{t('Local transcription needs whisper.cpp: run')} <code>brew install whisper-cpp</code> {t('in Terminal.')}</span>}
          {local.error && <div className="error-text" role="alert">{errText(local.error)}</div>}
        </div>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
