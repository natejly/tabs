import { useState } from 'react'
import { MAX_THREAD_TAG, MAX_THREAD_TAGS, normalizeTags } from '@boathouse/protocol'
import { errText } from '../api'
import { Banner, Button, Dialog } from '../ui'
import { t } from '../../../shared/i18n'

/** Free-text tags for a thread (a coding session or an old Bot thread): comma separated, up to 16, 64 characters each. `run` may throw; its message shows in the dialog. */
export function TagsDialog({ title, initial, onClose, run }: { title: string; initial: readonly string[]; onClose(): void; run(tags: string[]): Promise<unknown> }) {
  const [v, setV] = useState(initial.join(', '))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { setBusy(true); setErr(null); try { await run(normalizeTags(v)); onClose() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Dialog size="sm" title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} onClick={() => void go()}>{t('Save')}</Button></>}>
      <form className="stack gap-2" onSubmit={(e) => { e.preventDefault(); void go() }}>
        <input aria-label={t('Tags')} placeholder={t('wip, later, client')} value={v} onChange={(e) => setV(e.target.value)} autoFocus onFocus={(e) => e.currentTarget.select()} />
        <span className="muted">{t('Comma separated, up to {MAX_THREAD_TAGS} tags of {MAX_THREAD_TAG} characters. Settings can hide threads that carry chosen tags.', { MAX_THREAD_TAGS, MAX_THREAD_TAG })}</span>
      </form>
      {err && <Banner kind="error">{err}</Banner>}
    </Dialog>
  )
}
