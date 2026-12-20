import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { Button, askConfirm } from '../../ui'
import { pullsApi, type Detail, type Method, type Stack, type StackBody } from './api'
import { t } from '../../../../shared/i18n'

/** A pull request's stack: its layer position, jumps between layers, Merge stack, Rebase stack and auto-merge for the stack (P109). Shows nothing when the PR is in no stack. */
export function PrStack({ d, method, go, toast, onDone }: { d: Detail; method: Method; go?(url: string): void; toast(m: string): void; onDone(): void }) {
  const [st, setSt] = useState<Stack | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setSt(null); void pullsApi.stack(d.url).then((r) => setSt(r.stack)).catch(() => {}) }, [d.url, d.sha])
  const at = st?.layers.findIndex((l) => l.number === d.number) ?? -1
  if (!st || at < 0 || st.layers.length < 2) return null
  const layers = st.layers
  const merge = layers.slice(0, at + 1).filter((l) => l.state !== 'merged') // what a merge through this layer lands, bottom first
  const last = at === layers.length - 1
  const blocked = d.state !== 'open' ? 'Not open' : merge.some((l) => l.state !== 'open') ? 'A layer below is closed' : merge.some((l) => l.draft) ? 'A layer is a draft' : ''
  const run = async (action: StackBody['action'], ask: string) => {
    const open = action === 'rebase' ? layers.filter((l) => l.state !== 'merged') : merge
    if (!(await askConfirm({ title: ask, confirmLabel: t('Yes'), danger: action === 'merge' }))) return
    setBusy(true)
    try { const r = await pullsApi.stackAct(d.url, { action, method, id: d.id, heads: open.map((l) => ({ number: l.number, sha: l.sha })) }); toast(action === 'rebase' ? `Rebased ${r.landed} layers` : action === 'merge' ? `Merged ${r.landed} layers` : 'Auto-merge is on for the stack'); onDone() }
    catch (e) { toast(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="pr-edit" data-testid="pr-stack">
      <div className="pr-bar"><b>{t('Stack: layer {v0} of {length}', { v0: at + 1, length: layers.length })}</b><span className="pr-meta">{t('into {base}', { base: st.base })}</span></div>
      <ol className="pr-meta" style={{ margin: 0, paddingLeft: 20 }}>
        {layers.map((l) => (
          <li key={l.number} aria-current={l.number === d.number ? 'true' : undefined}>
            {l.number === d.number || !go ? <span>{l.number === d.number ? '> ' : ''}#{l.number} {l.title}</span> : <Button size="sm" variant="ghost" onClick={() => go(l.url)}>#{l.number} {l.title}</Button>}
            {' '}({l.state}{l.draft ? t(', draft') : ''})
          </li>
        ))}
      </ol>
      <div className="pr-bar">
        <Button size="sm" disabled={busy || !!blocked} title={blocked || undefined} onClick={() => void run('merge', `Merge ${merge.length} stack layer${merge.length === 1 ? '' : 's'} through #${d.number} into ${st.base}?`)}>{t('Merge stack')}</Button>
        <Button size="sm" variant="secondary" disabled={busy || !!blocked} title={blocked || undefined} onClick={() => void run('auto-merge', `Turn on auto-merge for ${merge.length} stack layer${merge.length === 1 ? '' : 's'} through #${d.number}?`)}>{t('Auto-merge stack')}</Button>
        <Button size="sm" variant="secondary" disabled={busy || !last || d.state !== 'open'} title={last ? undefined : t('Rebase from the top layer')} onClick={() => void run('rebase', 'Rebase every open layer onto the one below and push the branches to GitHub? Your local checkout is not touched.')}>{t('Rebase stack')}</Button>
      </div>
    </div>
  )
}
