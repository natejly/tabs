import type { BackgroundModelInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useAppOptional } from '../context'
import { fixMode, initialChoice } from '../lib/backgroundModel'
import { emit } from '../lib/bus'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/**
 * Background work (routines, heartbeats, wakes) cannot run on a plan model. This is the fix inline: a select of the
 * models that can, preselected to the cheapest, and the button that makes it the Background model. That is the setting those runs
 * fall back to, so one save fixes every Bot on a plan model. With none to offer it points at Settings instead of an empty select.
 */
export function BackgroundModelFix({ lead = 'Plan models only run chats you are watching.', retry, label = 'Background model', bare }: {
  lead?: string
  /** The text above already says it: draw only the select and the button. */
  bare?: boolean
  /** The failed run, when it can be repeated: offered once the model is saved. */
  retry?: () => Promise<unknown> | void
  label?: string
}) {
  const app = useAppOptional()
  const [info, setInfo] = useState<BackgroundModelInfo | null>(null)
  const [pick, setPick] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [again, setAgain] = useState<'idle' | 'running' | 'sent'>('idle')
  const load = useCallback(() => { api.backgroundModelOptions().then((i) => { setInfo(i); setPick((p) => (p && i.options.some((o) => o.id === p) ? p : initialChoice(i) ?? '')) }).catch(() => setInfo(null)) }, [])
  useEffect(() => { load(); window.addEventListener('focus', load); return () => window.removeEventListener('focus', load) }, [load])
  const mode = fixMode(info)
  if (mode === 'loading') return null
  if (mode === 'no-key') {
    return (
      <p className="hint row gap wrap" role="status" data-testid="background-fix">
        <span>{[lead, 'No other model can run background work yet. Turn on the Claude plan or sign in with ChatGPT.'].filter(Boolean).join(' ')}</span>
        <Button type="button" size="sm" variant="secondary" onClick={() => (app?.navigate ?? ((to: string) => emit('navigate', to)))('settings:models')}>{t('Open Settings › Models')}</Button>
      </p>
    )
  }
  const use = async () => {
    setBusy(true); setErr('')
    try { await api.patchSettings({ reviewerModel: pick }); setSaved(pick) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const useAndRun = async () => {
    setBusy(true); setErr('')
    try { await api.patchSettings({ reviewerModel: pick }); setSaved(pick) } catch (e) { setErr(errText(e)); setBusy(false); return }
    setBusy(false); setAgain('running')
    try { await retry?.(); setAgain('sent') } catch (e) { setErr(errText(e)); setAgain('idle') }
  }
  const name = info!.options.find((o) => o.id === saved)?.label
  return (
    <div className="stack gap" data-testid="background-fix">
      {!bare || saved ? <p className="hint">{saved ? `Saved. Background work now runs on ${name ?? 'that model'}.` : [lead, 'Choose a model for background work.'].filter(Boolean).join(' ')}</p> : null}
      <div className="row gap wrap">
        <select aria-label={label} value={pick} onChange={(e) => { setPick(e.target.value); setSaved(null); setAgain('idle') }}>
          {info!.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {retry
          ? <Button type="button" size="sm" variant="primary" loading={busy || again === 'running'} disabled={busy || again !== 'idle'} onClick={() => void useAndRun()}>{again === 'sent' ? t('Started') : t('Use and run now')}</Button>
          : <Button type="button" size="sm" variant={saved ? 'secondary' : 'primary'} loading={busy} disabled={busy || saved === pick} onClick={() => void use()}>{saved === pick ? t('Saved') : t('Use this model')}</Button>}
      </div>
      {err && <p className="hint" role="alert">{err}</p>}
    </div>
  )
}
