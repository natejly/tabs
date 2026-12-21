import type { CodeLinkedIssue, CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Button } from '../../../ui'
import { issueLinkApi, issuesApi, linkOf } from '../../issues/api'
import { t } from '../../../../../shared/i18n'

/** Details section "Linked items": the issues this session works on (T3 git-review-64). Link adds one by address, `owner/repo#12` is the Bot's to say through link_issue. */
export function LinkedIssues({ s }: { s: CodeSession }) {
  const [list, setList] = useState<CodeLinkedIssue[] | null>(null)
  const [url, setUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const issues = list ?? s.linkedIssues ?? []
  const run = (f: () => Promise<CodeLinkedIssue[]>) => { setErr(null); f().then(setList).catch((e) => setErr(errText(e))) }
  return (
    <div className="stack gap-2" data-testid="dp-issues">
      {issues.map((i) => (
        <div key={i.url} className="dp-row" data-testid="dp-issue">
          <a className="dp-label truncate" href={i.url} target="_blank" rel="noreferrer" title={i.title ?? i.url}>{i.displayKey}{i.title ? ` ${i.title}` : ''}</a>
          {i.state && <span className="hint">{i.state}</span>}
          <Button variant="ghost" size="sm" onClick={() => run(() => issueLinkApi.unlink(s.id, i.url))}>{t('Unlink')}</Button>
        </div>
      ))}
      <div className="dp-row">
        <input className="gx-field" aria-label={t('Issue address')} placeholder={t('Link an issue address')} spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button size="sm" disabled={!url.trim()} onClick={() => { const u = url.trim(); setUrl(''); run(async () => issueLinkApi.link(s.id, linkOf(await issuesApi.byUrl(u)))) }}>{t('Link')}</Button>
      </div>
      {err && <p className="dp-note bad" role="status">{err}</p>}
    </div>
  )
}
