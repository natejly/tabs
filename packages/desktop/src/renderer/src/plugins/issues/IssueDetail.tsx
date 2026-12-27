import { useCallback, useEffect, useMemo, useState } from 'react'
import { errText } from '../../api'
import { formatRelative } from '../../lib/format'
import { openItem } from '../../lib/stage'
import { useApp } from '../../context'
import { askConfirm, Banner, Button, MenuTrigger, SegmentedControl, Select, Spinner, type MenuEntry } from '../../ui'
import { Combobox } from '../../ui/index'
import { codeApi } from '../claude-code/api'
import { PlainMarkdown } from '../claude-code/tab/PlainMarkdown'
import { issueLinkApi, issuesApi, linkOf, type Detail, type Label, type Patch, type Reaction, type Ref } from './api'
import { eventText, feedOf, TRACKER_NAME } from './model'
import { reactionSign } from '../pulls/model'
import { t } from '../../../../shared/i18n'
import '../pulls/pulls.css'

const ago = (iso: string): string => formatRelative(Date.parse(iso), Date.now())
const REACTIONS = ['+1', '-1', 'laugh', 'hooray', 'confused', 'heart', 'rocket', 'eyes']

/** Reaction chips and an add menu. GitHub does not say which reactions are the owner's own, so a chip pressed here toggles for the rest of this view. */
function Reactions({ groups, onReact }: { groups: Reaction[]; onReact(content: string, on: boolean): void }) {
  const [mine, setMine] = useState<Set<string>>(new Set())
  const flip = (c: string) => { const on = !mine.has(c); setMine((m) => { const n = new Set(m); if (on) n.add(c); else n.delete(c); return n }); onReact(c, on) }
  const counts = new Map(groups.map((g) => [g.content, g.count]))
  return (
    <div className="pr-react">
      {[...new Set([...counts.keys(), ...mine])].map((c) => <Button key={c} size="sm" variant={mine.has(c) ? 'secondary' : 'ghost'} aria-pressed={mine.has(c)} onClick={() => flip(c)}>{reactionSign(c)} {(counts.get(c) ?? 0) + (mine.has(c) ? 1 : 0)}</Button>)}
      <Select label={t('Add reaction')} value="" placeholder={t('React')} options={REACTIONS.filter((v) => !mine.has(v)).map((value) => ({ value, label: reactionSign(value) }))} onChange={flip} />
    </div>
  )
}

/** One issue: description, activity, linked pull requests and sessions, with title, description, state, labels, assignees and comments changed as the owner's own presses. */
export function IssueDetailView({ url, back, toast }: { url: string; back(): void; toast(m: string): void }) {
  const { selected } = useApp()
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null)
  const [text, setText] = useState('')
  const [audience, setAudience] = useState<'internal' | 'public'>('internal')
  const [opts, setOpts] = useState<{ labels: Label[]; people: string[] } | null>(null)
  const [sessions, setSessions] = useState<{ id: string; title: string; state: string; agentId: string }[]>([])
  const [mine, setMine] = useState<{ id: string; agentId: string; title: string; linked: boolean }[]>([])
  const ref: Ref | null = d
  const load = useCallback(() => { setErr(''); issuesApi.byUrl(url).then(setD).catch((e) => setErr(errText(e))) }, [url])
  useEffect(load, [load])
  useEffect(() => { if (d) void issueLinkApi.sessions(d.url).then(setSessions).catch(() => setSessions([])) }, [d?.url]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (d && (d.caps.labels || d.caps.assignees)) void issuesApi.options({ tracker: d.tracker, scope: d.scope, ...(d.host ? { host: d.host } : {}), ...(d.accountId ? { accountId: d.accountId } : {}) }).then(setOpts).catch(() => setOpts(null)) }, [d?.url]) // eslint-disable-line react-hooks/exhaustive-deps
  const feed = useMemo(() => (d ? feedOf(d.comments, d.events) : []), [d])
  if (err) return <div className="pr-edit"><Button size="sm" variant="ghost" onClick={back}>{t('Back to issues')}</Button><Banner kind="error" onRetry={load}>{err}</Banner></div>
  if (!d || !ref) return <Spinner />

  const act = async (f: () => Promise<Detail>, done?: () => void) => { setBusy(true); try { setD(await f()); done?.() } catch (e) { toast(errText(e)) } finally { setBusy(false) } }
  const patch = (p: Patch) => act(() => issuesApi.update(ref, p))
  const save = () => { if (!editing) return; const p: Patch = {}; if (editing.title.trim() && editing.title !== d.title) p.title = editing.title.trim(); if (editing.body !== d.body) p.body = editing.body; void act(() => (Object.keys(p).length ? issuesApi.update(ref, p) : Promise.resolve(d)), () => setEditing(null)) }
  const send = async () => { const body = text.trim(); if (!body || !(await askConfirm({ title: t('Post this comment on {title}?', { title: d.title }), confirmLabel: t('Comment') }))) return; void act(() => issuesApi.comment(ref, body, d.commentAudiences ? audience : undefined), () => setText('')) }
  const react = (content: string, on: boolean, commentId?: string) => { void issuesApi.react(ref, content, on, commentId).catch((e) => toast(errText(e))) }
  const linkTo = async () => { const all = await codeApi.sessions().catch(() => []); setMine(all.filter((s) => s.state !== 'stopped' && s.state !== 'failed').map((s) => ({ id: s.id, agentId: s.agentId, title: s.title, linked: !!s.linkedIssues?.some((i) => i.url === d.url) }))) }
  const sessionItems: MenuEntry[] = mine.length ? mine.map((s) => ({ label: s.title || s.id, checked: s.linked, onSelect: () => { void (s.linked ? issueLinkApi.unlink(s.id, d.url) : issueLinkApi.link(s.id, linkOf(d))).then(() => { void issueLinkApi.sessions(d.url).then(setSessions); void linkTo() }).catch((e) => toast(errText(e))) } })) : [{ label: t('No running sessions'), disabled: true, onSelect: () => {} }]
  const labelOpts = (opts?.labels ?? []).filter((l) => !d.labels.some((x) => x.name === l.name)).map((l) => ({ value: l.name, label: l.name }))
  const peopleOpts = (opts?.people ?? []).filter((p) => !d.assignees.some((a) => a.login === p)).map((p) => ({ value: p, label: p }))
  const closedStates = d.states

  return (
    <div className="pr-edit" data-testid="issue-detail">
      <div className="pr-bar">
        <Button size="sm" variant="ghost" onClick={back}>{t('Back to issues')}</Button>
        <span className="pr-meta">{TRACKER_NAME[d.tracker]} {d.scope} {d.displayKey}</span>
        <span className="grow" />
        <Button size="sm" variant="secondary" onClick={() => void window.desktop.openExternal(d.url).catch(() => {})}>{t('Open on {v0}', { v0: TRACKER_NAME[d.tracker] })}</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={load}>{t('Refresh')}</Button>
        <MenuTrigger label={t('Link to a session')} items={sessionItems} onOpen={() => void linkTo()}>{(p) => <Button size="sm" variant="secondary" {...p}>{t('Link to a session')}</Button>}</MenuTrigger>
      </div>
      {editing ? (
        <>
          <input className="input" aria-label={t('Title')} maxLength={300} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
          <textarea className="input" aria-label={t('Description')} rows={10} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
          <div className="pr-bar"><Button size="sm" disabled={busy} onClick={save}>{t('Save')}</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>{t('Cancel')}</Button></div>
        </>
      ) : (
        <>
          <h2 className="pr-title"><span>{d.title}</span></h2>
          {d.caps.edit && <div className="pr-bar"><Button size="sm" variant="secondary" onClick={() => setEditing({ title: d.title, body: d.body })}>{t('Edit title and description')}</Button></div>}
          <div className="pr-desc">{d.body ? <PlainMarkdown text={d.body} /> : <span className="hint">{t('No description.')}</span>}</div>
          {d.caps.reactions && <Reactions groups={d.reactions ?? []} onReact={(c, on) => react(c, on)} />}
        </>
      )}
      <div className="pr-bar">
        {closedStates.length > 0 ? <Select label={t('State')} value={d.state.name} options={closedStates.map((s) => ({ value: s.name, label: s.name }))} onChange={(v) => { if (v !== d.state.name) void askConfirm({ title: t('Change {title} to {state}?', { title: d.title, state: v }), confirmLabel: t('Change'), danger: /clos|cancel|done|resolv/i.test(v) }).then((ok) => { if (ok) void patch({ state: v }) }) }} /> : <span className="pr-badge">{d.state.name}</span>}
        {d.author && <span className="pr-meta">{t('Opened by {login} {v1}', { login: d.author.login, v1: ago(d.createdAt) })}</span>}
      </div>
      {d.caps.labels && (
        <div className="pr-bar" aria-label={t('Labels')}>
          {d.labels.map((l) => <span key={l.name} className="pr-badge pr-tag">{l.name}<Button size="sm" variant="ghost" icon="x" className="pr-x" aria-label={`Remove label ${l.name}`} disabled={busy} onClick={() => void patch({ removeLabels: [l.name] })} /></span>)}
          {labelOpts.length > 0 && <Combobox label={t('Add label')} value="" placeholder={t('Add label')} options={labelOpts} onChange={(v) => { if (v) void patch({ addLabels: [v] }) }} />}
        </div>
      )}
      {d.caps.assignees && (
        <div className="pr-bar" aria-label={t('Assignees')}>
          {d.assignees.map((a) => <span key={a.login} className="pr-badge pr-tag">{a.login}<Button size="sm" variant="ghost" icon="x" className="pr-x" aria-label={`Unassign ${a.login}`} disabled={busy} onClick={() => void patch({ removeAssignees: [a.login] })} /></span>)}
          {peopleOpts.length > 0 && <Combobox label={t('Assign')} value="" placeholder={t('Assign')} options={peopleOpts} onChange={(v) => { if (v) void patch({ addAssignees: [v] }) }} />}
        </div>
      )}
      {d.linkedPullRequests.length > 0 && (
        <section className="pr-tl" aria-label={t('Linked pull requests')}>
          <h4 className="pr-meta">{t('Linked pull requests')}</h4>
          {d.linkedPullRequests.map((p) => (
            <div key={p.url} className="pr-item">
              <div className="pr-item-head">
                <a className="pr-link" href={p.url} target="_blank" rel="noreferrer">{p.repository} #{p.number}</a><span>{p.title}</span>
                <span className="pr-badge" data-tone={p.state === 'merged' ? 'ok' : p.state === 'closed' ? 'bad' : undefined}>{p.isDraft ? 'draft' : p.state}</span>
                {p.closesIssue && <span className="pr-badge">{t('closes this')}</span>}
                {/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(p.url) && <Button size="sm" variant="ghost" onClick={() => openItem({ kind: 'pulls', ref: p.url, botId: selected?.id ?? '', title: `#${p.number}` }, { beside: true })}>{t('Open here')}</Button>}
              </div>
            </div>
          ))}
        </section>
      )}
      {sessions.length > 0 && (
        <section className="pr-tl" aria-label={t('Linked sessions')}>
          <h4 className="pr-meta">{t('Linked sessions')}</h4>
          {sessions.map((s) => (
            <div key={s.id} className="pr-item"><div className="pr-item-head"><Button size="sm" variant="ghost" onClick={() => openItem({ kind: 'code', ref: s.id, botId: s.agentId, title: s.title }, { beside: true })}>{s.title || s.id}</Button><span className="pr-meta">{s.state}</span><Button size="sm" variant="ghost" onClick={() => void issueLinkApi.unlink(s.id, d.url).then(() => issueLinkApi.sessions(d.url).then(setSessions)).catch((e) => toast(errText(e)))}>{t('Unlink')}</Button></div></div>
          ))}
        </section>
      )}
      <section className="pr-tl" aria-label={t('Activity')}>
        <h4 className="pr-meta">{t('Activity')}</h4>
        {feed.length === 0 && <span className="hint">{t('Nothing yet.')}</span>}
        {feed.map((it) => it.kind === 'comment' ? (
          <div key={`c${it.c.id}`} className="pr-item">
            <div className="pr-item-head"><strong>{it.c.author?.login ?? t('Someone')}</strong><span className="pr-meta">{ago(it.c.createdAt)}</span>{it.c.internal && <span className="pr-badge" data-tone="warn">{t('internal note')}</span>}{it.c.url && <a className="pr-meta pr-link" href={it.c.url} target="_blank" rel="noreferrer">{t('Open')}</a>}</div>
            <PlainMarkdown text={it.c.body} />
            {d.caps.reactions && <Reactions groups={it.c.reactions ?? []} onReact={(c, on) => react(c, on, it.c.id)} />}
          </div>
        ) : <div key={`e${it.e.id}`} className="pr-meta">{ago(it.e.createdAt)} - {eventText(it.e)}</div>)}
      </section>
      {d.caps.comment && (
        <div className="pr-edit">
          {d.commentAudiences && <SegmentedControl label={t('Comment audience')} value={audience} options={[{ value: 'internal', label: t('Internal note') }, { value: 'public', label: t('Reply to customer') }]} onChange={(v) => setAudience(v as 'internal' | 'public')} />}
          <textarea className="input" aria-label={t('Comment')} rows={4} placeholder={t('Leave a comment')} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="pr-bar"><Button size="sm" disabled={busy || !text.trim()} onClick={send}>{d.commentAudiences && audience === 'internal' ? t('Add internal note') : t('Comment')}</Button></div>
        </div>
      )}
    </div>
  )
}
