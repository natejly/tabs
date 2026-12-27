import type { CodeLinkedPr, CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Button, Switch } from '../../../ui'
import { tabApi } from './api'
import { prsOf, prWord } from './prState'
import { LinkSection } from './LinkedIssues'
import { t } from '../../../../../shared/i18n'

/** Details section: pull requests linked to the session with their state, each with its Watch switch (wakes the Bot on a failed check, a new comment or review, a conflict or a merge-queue drop) and Unlink (Dismiss for the one Tabs opened); Link adds one by address. */
export function PullRequests({ s }: { s: CodeSession }) {
  const [list, setList] = useState<CodeLinkedPr[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const prs = list ?? prsOf(s)
  const run = (f: () => Promise<CodeLinkedPr[]>) => { setErr(null); f().then(setList).catch((e) => setErr(errText(e))) }
  return (
    <LinkSection id="dp-h-pull-requests" title={t('Pull requests')} addLabel={t('Link a pull request')} fieldLabel={t('Pull request address')} testid="dp-prs" addTestid="dp-pr-add" err={err} onAdd={(u) => run(() => tabApi.linkPr(s.id, u))}>
      {prs.map((p) => {
        const off = p.url === s.result?.pr?.url ? t('Dismiss') : t('Unlink')
        return (
          <div key={p.url} className="dp-row dp-pr" data-testid="dp-pr">
            <a className="dp-label truncate" href={p.url} target="_blank" rel="noreferrer" title={p.title ?? p.url}>{p.url.replace(/^https:\/\//, '')}</a>
            <Button variant="ghost" size="sm" icon="x" className="dp-icon-btn" aria-label={off} tip={off} onClick={() => run(() => tabApi.unlinkPr(s.id, p.url))} />
            <span className="dp-count truncate" data-testid="dp-pr-state">{(p.state || p.number) && prWord(p)}</span>
            <Switch label={t('Watch')} showLabel checked={!!p.watch} onChange={(on) => run(() => tabApi.watchPr(s.id, p.url, on))} />
          </div>
        )
      })}
    </LinkSection>
  )
}
