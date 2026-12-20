import type { CodeLinkedPr, CodeSession } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Button, Switch } from '../../../ui'
import { tabApi } from './api'

/** Details section: pull requests linked to the session, each with its Watch switch (wakes the Bot on a failed check, a new comment or review, or a conflict) and Unlink; Link adds one by address. */
export function PullRequests({ s }: { s: CodeSession }) {
  const [list, setList] = useState<CodeLinkedPr[] | null>(null)
  const [url, setUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const prs = list ?? [...(s.result?.pr && !s.linkedPrs?.some((p) => p.url === s.result?.pr?.url) ? [{ url: s.result.pr.url }] : []), ...(s.linkedPrs ?? [])]
  const run = (f: () => Promise<CodeLinkedPr[]>) => { setErr(null); f().then(setList).catch((e) => setErr(errText(e))) }
  return (
    <div className="stack gap-2" data-testid="dp-prs">
      {prs.map((p) => (
        <div key={p.url} className="dp-row" data-testid="dp-pr">
          <a className="dp-label truncate" href={p.url} target="_blank" rel="noreferrer">{p.url.replace(/^https:\/\//, '')}</a>
          <Switch label="Watch" showLabel checked={!!p.watch} onChange={(on) => run(() => tabApi.watchPr(s.id, p.url, on))} />
          {p.url !== s.result?.pr?.url && <Button variant="ghost" size="sm" onClick={() => run(() => tabApi.unlinkPr(s.id, p.url))}>Unlink</Button>}
        </div>
      ))}
      <div className="dp-row">
        <input className="gx-field" aria-label="Pull request address" placeholder="Link a pull request address" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button size="sm" disabled={!url.trim()} onClick={() => { run(() => tabApi.linkPr(s.id, url.trim())); setUrl('') }}>Link</Button>
      </div>
      {err && <p className="dp-note bad" role="status">{err}</p>}
    </div>
  )
}
