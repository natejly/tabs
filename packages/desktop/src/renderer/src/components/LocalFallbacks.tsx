import { localFallbacks, type LocalFallback } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useAppOptional } from '../context'
import { emit } from '../lib/bus'
import { Banner, Button } from '../ui'
import { NO_KEY_NOTE } from './onboarding/cards'
import { t } from '../../../shared/i18n'

const DISMISSED = 'boathouse.localFallbacksDismissed'
const read = (): boolean => { try { return localStorage.getItem(DISMISSED) === '1' } catch { return false } }

/** Features running on local stand-ins (no cloud model connected). Empty until the server has answered. */
export function useLocalFallbacks(): LocalFallback[] {
  const [list, setList] = useState<LocalFallback[]>([])
  const settings = useAppOptional()?.settings
  const backgroundModel = settings?.reviewerModel
  useEffect(() => {
    let live = true
    const load = () => {
      Promise.all([api.retrievalStatus().catch(() => null), api.providers().catch(() => []), api.chatgpt().catch(() => null), api.localRuntimes().catch(() => null)])
        .then(([r, provs, gpt, rt]) => {
          if (!live) return
          const keyed = (id: string) => provs.some((p) => p.id === id && p.connected)
          setList(localFallbacks({
            openaiKey: keyed('openai'),
            anthropicKey: keyed('anthropic'),
            fireworksKey: keyed('fireworks'),
            chatgptPlan: gpt?.status === 'connected' && gpt.sharing,
            localRuntime: !!rt?.runtimes.some((x) => x.running),
            ...(backgroundModel ? { backgroundModel } : {}),
            ...(r?.provider ? { retrieval: r.provider } : {}),
          }))
        })
        .catch(() => {})
    }
    load()
    window.addEventListener('focus', load)
    return () => { live = false; window.removeEventListener('focus', load) }
  }, [backgroundModel])
  return list
}

const openModels = () => emit('navigate', 'settings:models')

/** The note for one feature, with a way to fix it. Nothing when a cloud model is connected. */
export function LocalFallbackHint({ feature }: { feature: LocalFallback['feature'] }) {
  const f = useLocalFallbacks().find((x) => x.feature === feature)
  if (!f) return null
  return (
    <p className="hint row gap wrap" role="status">
      <span>{f.note}</span>
      <Button type="button" onClick={openModels} size="sm">{t('Open Models')}</Button>
    </p>
  )
}

/** Shown once: what runs locally without a cloud model. Dismissing it (or connecting one) is remembered. */
export function LocalFallbackBanner() {
  const list = useLocalFallbacks()
  const [gone, setGone] = useState(read)
  if (gone || !list.length) return null
  const dismiss = () => { try { localStorage.setItem(DISMISSED, '1') } catch { /* private mode */ } setGone(true) }
  return (
    <Banner onDismiss={dismiss}>
      {NO_KEY_NOTE}{' '}
      <Button type="button" onClick={openModels} size="sm">{t('Open Models')}</Button>
    </Banner>
  )
}

/** "Downloading the search model, 42%" while the embedding model downloads on first use; its error when that failed. Polls only while active. */
export function SearchModelStatus({ setting }: { setting?: string } = {}) {
  const [s, setS] = useState<Awaited<ReturnType<typeof api.retrievalStatus>> | null>(null)
  useEffect(() => {
    let live = true, t: ReturnType<typeof setTimeout> | undefined
    const tick = () => api.retrievalStatus().then((r) => { if (!live) return; setS(r); if (r.download || r.engine === 'downloading') t = setTimeout(tick, 1500) }).catch(() => {})
    tick()
    return () => { live = false; clearTimeout(t) }
  }, [])
  if (s?.download) {
    const pct = s.download.total ? Math.round((s.download.received / s.download.total) * 100) : null
    return <p className="hint" role="status" data-setting={setting}>{t('Downloading the search model once ({v0}{v1} MB{v2}). Search uses keywords until it finishes.', { v0: Math.round(s.download.received / 1e6), v1: s.download.total ? ` of ${Math.round(s.download.total / 1e6)}` : '', v2: pct !== null ? `, ${pct}%` : '' })}</p>
  }
  return s?.engine === 'failed' && s.error ? <p className="hint" role="alert" data-setting={setting}>{errText(s.error)}</p> : null
}
