import type { CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { Button } from '../../../ui'
import { tabApi } from './api'
import { prsOf, prWord } from './prState'
import { t } from '../../../../../shared/i18n'

/** The header's pull request chip: the first PR's state with a link, and the eye that watches it (wakes the Bot on a failed check, new comment or review, conflict or a merge-queue drop). */
export function PrChip({ s }: { s: CodeSession }) {
  const list = prsOf(s)
  const [busy, setBusy] = useState(false)
  const first = list[0]
  if (!first) return null
  const watching = !!first.watch
  const toggle = () => { setBusy(true); void tabApi.watchPr(s.id, first.url, !watching).catch(() => {}).finally(() => setBusy(false)) }
  return (
    <span className="ct-pr" data-testid="ct-pr" data-state={first.state}>
      <a className="hint" href={first.url} target="_blank" rel="noreferrer" title={first.title ?? first.url}>{prWord(first, list.length - 1)}</a>
      {first.state !== 'merged' && first.state !== 'closed' && <Button size="sm" variant="ghost" icon={watching ? 'eye' : 'eyeoff'} aria-label={watching ? t('Stop watching this pull request') : t('Watch this pull request')} aria-pressed={watching} disabled={busy} onClick={toggle} />}
    </span>
  )
}
