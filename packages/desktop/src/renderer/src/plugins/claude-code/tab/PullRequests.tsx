import type { CodeLinkedPr, CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Button, Switch } from '../../../ui'
import { tabApi } from './api'
import { prsOf, prWord } from './prState'
import { t } from '../../../../../shared/i18n'

/** Details section: pull requests linked to the session with their state, each with its Watch switch (wakes the Bot on a failed check, a new comment or review, a conflict or a merge-queue drop) and Unlink (Dismiss for the one Tabs opened); Link adds one by address. */
export function PullRequests({ s }: { s: CodeSession }) {
  const [list, setList] = useState<CodeLinkedPr[] | null>(null)
  const [url, setUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const prs = list ?? prsOf(s)
  const run = (f: () => Promise<CodeLinkedPr[]>) => { setErr(null); f().then(setList).catch((e) => setErr(errText(e))) }
  return (
    <div className="stack gap-2" data-testid="dp-prs">
      {prs.map((p) => (
        <div key={p.url} className="dp-row" data-testid="dp-pr">
          <a className="dp-label truncate" href={p.url} target="_blank" rel="noreferrer" title={p.title ?? p.url}>{p.url.replace(/^https:\/\//, '')}</a>
          {(p.state || p.number) && <span className="hint" data-testid="dp-pr-state">{prWord(p)}</span>}
          <Switch label={t('Watch')} showLabel checked={!!p.watch} onChange={(on) => run(() => tabApi.watchPr(s.id, p.url, on))} />
          <Button variant="ghost" size="sm" onClick={() => run(() => tabApi.unlinkPr(s.id, p.url))}>{p.url === s.result?.pr?.url ? t('Dismiss') : t('Unlink')}</Button>
        </div>
      ))}
      <div className="dp-row">
        <input className="gx-field" aria-label={t('Pull request address')} placeholder={t('Link a pull request address')} spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button size="sm" disabled={!url.trim()} onClick={() => { run(() => tabApi.linkPr(s.id, url.trim())); setUrl('') }}>{t('Link')}</Button>
      </div>
      {err && <p className="dp-note bad" role="status">{err}</p>}
    </div>
  )
}
