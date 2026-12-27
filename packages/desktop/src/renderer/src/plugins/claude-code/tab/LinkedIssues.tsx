import type { CodeLinkedIssue, CodeSession } from '@boathouse/protocol'
import { useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { Button } from '../../../ui'
import { issueLinkApi, issuesApi, linkOf } from '../../issues/api'
import { t } from '../../../../../shared/i18n'

/** A section of linked addresses: the heading, one row each, and a "+" that opens the field to add one (no field standing empty). */
export function LinkSection({ id, title, addLabel, fieldLabel, testid, addTestid, err, onAdd, children }: { id: string; title: string; addLabel: string; fieldLabel: string; testid: string; addTestid: string; err: string | null; onAdd(url: string): void; children: ReactNode }) {
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const close = () => { setAdding(false); setUrl('') }
  const add = () => { const u = url.trim(); if (!u) return; close(); onAdd(u) }
  return (
    <section className="dp-sec" aria-labelledby={id} data-testid={testid}>
      <div className="dp-head"><h3 id={id}>{title}</h3><Button variant="ghost" size="sm" icon="plus" className="dp-icon-btn" aria-label={addLabel} tip={addLabel} aria-expanded={adding} data-testid={addTestid} onClick={() => (adding ? close() : setAdding(true))} /></div>
      {children}
      {adding && (
        <div className="dp-row dp-link-row">
          <input className="gx-field" aria-label={fieldLabel} placeholder={fieldLabel} spellCheck={false} autoFocus value={url} onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') add(); else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }} />
          <Button size="sm" disabled={!url.trim()} onClick={add}>{t('Link')}</Button>
        </div>
      )}
      {err && <p className="dp-note bad" role="status">{err}</p>}
    </section>
  )
}

/** Details section "Linked items": the issues this session works on (git-review-64). Link adds one by address, `owner/repo#12` is the Bot's to say through link_issue. */
export function LinkedIssues({ s }: { s: CodeSession }) {
  const [list, setList] = useState<CodeLinkedIssue[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const issues = list ?? s.linkedIssues ?? []
  const run = (f: () => Promise<CodeLinkedIssue[]>) => { setErr(null); f().then(setList).catch((e) => setErr(errText(e))) }
  return (
    <LinkSection id="dp-h-linked" title={t('Linked items')} addLabel={t('Link an issue')} fieldLabel={t('Issue address')} testid="dp-issues" addTestid="dp-issue-add" err={err}
      onAdd={(u) => run(async () => issueLinkApi.link(s.id, linkOf(await issuesApi.byUrl(u))))}>
      {issues.map((i) => (
        <div key={i.url} className="dp-row" data-testid="dp-issue">
          <a className="dp-label truncate" href={i.url} target="_blank" rel="noreferrer" title={i.title ?? i.url}>{i.displayKey}{i.title ? ` ${i.title}` : ''}</a>
          {i.state && <span className="dp-count">{i.state}</span>}
          <Button variant="ghost" size="sm" icon="x" className="dp-icon-btn" aria-label={t('Unlink {key}', { key: i.displayKey })} tip={t('Unlink')} onClick={() => run(() => issueLinkApi.unlink(s.id, i.url))} />
        </div>
      ))}
    </LinkSection>
  )
}
