// Pull request code tab (T3 git-review-42, 43): the diff in the shared viewer, review threads under their lines, pending line comments kept on this device, and one submitted review.
import type { CodeDiffFile } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Checkbox, Dialog, Select, SegmentedControl, Spinner, askConfirm } from '../../ui'
import { PrDiffFiles, type LineExtra } from '../claude-code/CodeDiff'
import { PlainMarkdown } from '../claude-code/tab/PlainMarkdown'
import { pullsApi, type Detail, type Draft, type Review, type Thread, type Verdict } from './api'
import { ignoreWhitespace } from './diffws'
import { HandoffMenu } from './PrCheckout'
import type { PrRef } from './handoff'
import { codeWrapDefault } from '../../lib/codeWrap'
import { t } from '../../../../shared/i18n'
import { t as tr } from '../../../../shared/i18n'

const draftKey = (url: string): string => `tabs.pulls.drafts:${url}`
/** Pending line comments live on this device until the review is submitted. */
export function loadDrafts(url: string): Draft[] {
  try { const v = JSON.parse(localStorage.getItem(draftKey(url)) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is Draft => !!x && typeof x.id === 'string' && typeof x.path === 'string' && typeof x.line === 'number' && typeof x.body === 'string') : [] } catch { return [] }
}
const saveDrafts = (url: string, d: Draft[]): void => { try { if (d.length) localStorage.setItem(draftKey(url), JSON.stringify(d)); else localStorage.removeItem(draftKey(url)) } catch { /* not remembered */ } }

/** The commit each open pull request's diff was read at; a merge or review of a newer head asks to load it first. */
const readSha = new Map<string, string>()
/** True (and says so) when the head moved since the owner read the diff. */
export async function headMoved(url: string, toast: (m: string) => void): Promise<boolean> {
  const was = readSha.get(url); if (!was) return false
  const now = await pullsApi.head(url).then((h) => h.sha).catch(() => was)
  if (now === was) return false
  toast(t('New commits were pushed. Open Files changed and load them first.')); return true
}
export const prRef = (d: Detail): PrRef => ({ repo: d.repo, number: d.number, url: d.url, head: d.head, base: d.base })

/** Submit one review: the pending line comments plus a verdict and summary. The server refuses when the head is not the commit that was read. */
export async function sendReview(d: Detail, event: Verdict, body: string, drafts: Draft[]): Promise<void> {
  const sha = readSha.get(d.url) ?? (await pullsApi.head(d.url)).sha
  await pullsApi.submit({ url: d.url, prId: d.id, sha, event, body, comments: drafts.map(({ path, line, side, body: b }) => ({ path, line, side, body: b })) })
  saveDrafts(d.url, [])
}

function Editor({ initial = '', label, onSave, onCancel }: { initial?: string; label: string; onSave(t: string): void; onCancel(): void }) {
  const [t, setT] = useState(initial)
  return (
    <div className="pr-edit">
      <textarea className="input" aria-label={label} rows={3} autoFocus value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && t.trim()) onSave(t.trim()); if (e.key === 'Escape') onCancel() }} />
      <div className="pr-bar"><Button size="sm" disabled={!t.trim()} onClick={() => onSave(t.trim())}>{tr('Save')}</Button><Button size="sm" variant="secondary" onClick={onCancel}>{tr('Cancel')}</Button></div>
    </div>
  )
}

function ThreadView({ t, pr, act, busy }: { t: Thread; pr: PrRef; act(b: Parameters<typeof pullsApi.thread>[0]): void; busy: boolean }) {
  const [shown, setShown] = useState(!t.resolved)
  const [reply, setReply] = useState(false)
  const [edit, setEdit] = useState<string | null>(null)
  const items = t.comments.map((c) => ({ who: c.who, body: c.body, path: t.path, line: t.line }))
  if (!shown) return <div className="pr-bar"><span className="pr-badge">{tr('resolved')}</span><span className="pr-meta">{t.comments[0]?.who}: {t.comments[0]?.body.slice(0, 80)}</span><Button size="sm" variant="ghost" onClick={() => setShown(true)}>{tr('Show')}</Button></div>
  return (
    <div className="pr-item" data-testid="pr-thread">
      {t.comments.map((c) => (
        <div key={c.id}>
          <div className="pr-item-head"><strong>{c.who || tr('Someone')}</strong><span className="pr-meta">{c.at.slice(0, 16).replace('T', ' ')}</span>{c.canEdit && edit !== c.id && <Button size="sm" variant="ghost" onClick={() => setEdit(c.id)}>{tr('Edit')}</Button>}</div>
          {edit === c.id ? <Editor initial={c.body} label={tr('Edit comment')} onCancel={() => setEdit(null)} onSave={(b) => { setEdit(null); act({ kind: 'edit', id: c.id, body: b }) }} /> : <PlainMarkdown text={c.body} />}
        </div>
      ))}
      {reply ? <Editor label={tr('Reply')} onCancel={() => setReply(false)} onSave={(b) => { setReply(false); act({ kind: 'reply', id: t.id, body: b }) }} /> : (
        <div className="pr-bar">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setReply(true)}>{tr('Reply')}</Button>
          {t.canResolve && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ kind: t.resolved ? 'unresolve' : 'resolve', id: t.id })}>{t.resolved ? tr('Unresolve') : tr('Resolve')}</Button>}
          <HandoffMenu pr={pr} items={items} />
        </div>
      )}
    </div>
  )
}

const sideOf = (kind: string): 'LEFT' | 'RIGHT' => (kind === 'del' ? 'LEFT' : 'RIGHT')
const keyOf = (path: string, side: string, line: number): string => `${path}\0${side}\0${line}`

/** The "Files changed" view of one pull request. */
export function PrFiles({ d, toast, onSubmitted, goto }: { /** A file to scroll to (a guide stop). */ goto?: { path: string; n: number }; d: Detail; toast(m: string): void; onSubmitted(): void }) {
  const url = d.url
  const [commit, setCommit] = useState('')
  const [files, setFiles] = useState<CodeDiffFile[] | null>(null)
  const [err, setErr] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [fresh, setFresh] = useState(false) // a newer head exists than the one read
  const [rev, setRev] = useState(0)
  const [drafts, setDrafts] = useState<Draft[]>(() => loadDrafts(url))
  const [composing, setComposing] = useState<{ path: string; line: number; side: 'LEFT' | 'RIGHT' } | null>(null)
  const [editing, setEditing] = useState('')
  const [wrap, setWrap] = useState(codeWrapDefault)
  const [ws, setWs] = useState(false)
  const [hideTests, setHideTests] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  const setAll = (n: Draft[]) => { setDrafts(n); saveDrafts(url, n) }

  const load = useCallback(async () => {
    setErr(''); setFiles(null)
    try {
      const [f, r] = await Promise.all([pullsApi.diff(url, commit || undefined), pullsApi.review(url)])
      if (!alive.current) return
      setFiles(f.files); setReview(r); setFresh(false); readSha.set(url, r.sha)
    } catch (e) { if (alive.current) setErr(errText(e)) }
  }, [url, commit])
  useEffect(() => { void load() }, [load, rev])
  // A push while this is open: say so, never swap the diff under the reader.
  useEffect(() => {
    const t = setInterval(() => { const was = readSha.get(url); if (was) void pullsApi.head(url).then((h) => { if (alive.current && h.sha !== was) setFresh(true) }).catch(() => {}) }, 30_000)
    return () => clearInterval(t)
  }, [url])

  const shownFiles = useMemo(() => (files ?? []).map((f) => (ws && f.patch ? { ...f, patch: ignoreWhitespace(f.patch) } : f)), [files, ws])
  const pr = prRef(d)
  const act = useCallback((b: Parameters<typeof pullsApi.thread>[0]) => { setBusy(true); pullsApi.thread(b).then(() => pullsApi.review(url)).then((r) => { if (alive.current) setReview((cur) => (cur ? { ...cur, threads: r.threads } : r)) }).catch((e) => toast(errText(e))).finally(() => alive.current && setBusy(false)) }, [url, toast])

  // Threads that sit on a line this diff shows are drawn under it; the rest are listed below.
  const onLine = useMemo(() => { const m = new Map<string, Thread[]>(); if (!commit) for (const t of review?.threads ?? []) if (!t.outdated) m.set(keyOf(t.path, t.side, t.line), [...(m.get(keyOf(t.path, t.side, t.line)) ?? []), t]); return m }, [review, commit])
  const lineSet = useMemo(() => {
    const s = new Set<string>()
    for (const f of files ?? []) { let o = 0, n = 0; for (const l of (f.patch ?? '').split('\n')) { const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l); if (h) { o = +h[1]!; n = +h[2]!; continue } if (!o && !n) continue; if (l.startsWith('+')) s.add(keyOf(f.path, 'RIGHT', n++)); else if (l.startsWith('-')) s.add(keyOf(f.path, 'LEFT', o++)); else if (!l.startsWith('\\')) { s.add(keyOf(f.path, 'RIGHT', n++)); o++ } } }
    return s
  }, [files])
  const elsewhere = (review?.threads ?? []).filter((t) => !!commit || t.outdated || !lineSet.has(keyOf(t.path, t.side, t.line)))

  const extra: LineExtra = useMemo(() => ({
    pick: (path, l) => setComposing({ path, line: l.no!, side: sideOf(l.kind) }),
    render: (path, l) => {
      if (l.no === undefined) return null
      const side = sideOf(l.kind), k = keyOf(path, side, l.no)
      const ts = onLine.get(k), ds = drafts.filter((x) => x.path === path && x.line === l.no && x.side === side)
      const comp = composing && composing.path === path && composing.line === l.no && composing.side === side
      if (!ts?.length && !ds.length && !comp) return null
      return (
        <div className="cd-ext" data-testid="pr-line-ext">
          {ts?.map((t) => <ThreadView key={t.id} t={t} pr={pr} act={act} busy={busy} />)}
          {ds.map((x) => editing === x.id
            ? <Editor key={x.id} initial={x.body} label={t('Edit pending comment')} onCancel={() => setEditing('')} onSave={(b) => { setEditing(''); setAll(drafts.map((y) => (y.id === x.id ? { ...y, body: b } : y))) }} />
            : <div key={x.id} className="pr-item"><div className="pr-item-head"><span className="pr-badge" data-tone="warn">{t('pending')}</span><span className="pr-meta">{t('Not sent until you submit the review')}</span><Button size="sm" variant="ghost" onClick={() => setEditing(x.id)}>{t('Edit')}</Button><Button size="sm" variant="ghost" onClick={() => setAll(drafts.filter((y) => y.id !== x.id))}>{t('Delete')}</Button></div><PlainMarkdown text={x.body} /></div>)}
          {comp && <Editor label={t('Line comment')} onCancel={() => setComposing(null)} onSave={(b) => { setAll([...drafts, { id: `${Date.now()}`, path, line: l.no!, side, body: b }]); setComposing(null) }} />}
        </div>
      )
    },
  }), [onLine, drafts, composing, editing, busy, act]) // eslint-disable-line react-hooks/exhaustive-deps

  const commits = d.commits
  return (
    <div className="pr-edit">
      <div className="pr-bar">
        <Select label={t('Changes')} value={commit} options={[{ value: '', label: `All commits (${commits.length})` }, ...commits.map((c) => ({ value: c.sha, label: `${c.sha.slice(0, 7)} ${c.subject}`.slice(0, 80) }))]} onChange={setCommit} />
        <Checkbox label={t('Wrap lines')} checked={wrap} onChange={setWrap} />
        <Checkbox label={t('Hide whitespace')} checked={ws} onChange={setWs} />
        <Checkbox label={t('Hide test files')} checked={hideTests} onChange={setHideTests} />
        <span className="grow" />
        <Button size="sm" disabled={d.state !== 'open'} onClick={() => setForm(true)}>{t('Review{v0}', { v0: drafts.length ? ` (${drafts.length})` : '' })}</Button>
      </div>
      {fresh && <Banner kind="info" onRetry={() => { setRev((r) => r + 1) }} retryLabel="Load new commits">{t('New commits were pushed to this branch. Merging or submitting a review waits until you load them.')}</Banner>}
      {err ? <Banner kind="error" onRetry={() => setRev((r) => r + 1)}>{err}</Banner>
        : !files ? <Spinner />
        : <div className={`cd${wrap ? ' cd-wrap' : ''}`}><PrDiffFiles key={`${commit}:${rev}:${ws}`} id={`pr:${url}`} base={d.base} files={shownFiles} hideTests={hideTests} setHideTests={setHideTests} extra={extra} goto={goto} /></div>}
      {elsewhere.length > 0 && (
        <div className="pr-edit" aria-label={t('Conversations not on this diff')}>
          <strong>{t('Other conversations')}</strong>
          {elsewhere.map((t) => <div key={t.id}><span className="pr-meta">{t.path}{t.line ? `:${t.line}` : ''}{t.outdated ? tr(' (outdated)') : ''}</span><ThreadView t={t} pr={pr} act={act} busy={busy} /></div>)}
        </div>
      )}
      {form && <ReviewForm d={d} drafts={drafts} onClose={() => setForm(false)} onDone={() => { setForm(false); setDrafts([]); toast(t('Review submitted')); onSubmitted() }} toast={toast} />}
    </div>
  )
}

const VERDICTS: { value: Verdict; label: string }[] = [{ value: 'COMMENT', get label() { return t('Comment') } }, { value: 'APPROVE', get label() { return t('Approve') } }, { value: 'REQUEST_CHANGES', get label() { return t('Request changes') } }]
function ReviewForm({ d, drafts, onClose, onDone, toast }: { d: Detail; drafts: Draft[]; onClose(): void; onDone(): void; toast(m: string): void }) {
  const [event, setEvent] = useState<Verdict>('COMMENT')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const need = event !== 'APPROVE' && !body.trim() && drafts.length === 0
  return (
    <Dialog title={t('Submit review')} size="md" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={busy} disabled={need} onClick={() => { setBusy(true); sendReview(d, event, body, drafts).then(onDone, (e) => { toast(errText(e)); setBusy(false) }) }}>{t('Submit review')}</Button></>}>
      <div className="pr-edit">
        <SegmentedControl label={t('Review')} value={event} options={VERDICTS} onChange={(v) => setEvent(v as Verdict)} />
        <textarea className="input" aria-label={t('Summary')} rows={5} placeholder={t('Summary (optional for approve)')} value={body} onChange={(e) => setBody(e.target.value)} />
        <p className="hint">{drafts.length === 0 ? t('No pending line comments.') : `${drafts.length} pending line comment${drafts.length === 1 ? '' : 's'} will be sent with it.`}</p>
      </div>
    </Dialog>
  )
}

/** Header shortcut: approve in two presses (button, then confirm), with any pending line comments. */
export async function quickApprove(d: Detail, toast: (m: string) => void): Promise<boolean> {
  const drafts = loadDrafts(d.url)
  if (!(await askConfirm({ title: `Approve #${d.number}?${drafts.length ? ` ${drafts.length} pending line comment${drafts.length === 1 ? '' : 's'} will be sent too.` : ''}`, confirmLabel: t('Approve') }))) return false
  try { await sendReview(d, 'APPROVE', '', drafts); toast(t('Approved')); return true } catch (e) { toast(errText(e)); return false }
}
