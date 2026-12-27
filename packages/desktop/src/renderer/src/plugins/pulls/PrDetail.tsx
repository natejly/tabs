import { useCallback, useEffect, useMemo, useState } from 'react'
import { forPlatform } from '../../../../shared/platformWords'
import { errText } from '../../api'
import { formatRelative } from '../../lib/format'
import { Button, MenuTrigger, Select, Spinner, Switch, askConfirm, Dialog, SegmentedControl, type MenuEntry } from '../../ui'
import { Combobox, PopoverTrigger } from '../../ui/index'
import { PlainMarkdown } from '../claude-code/tab/PlainMarkdown'
import { Badges } from './Badges'
import { pullsApi, type ActBody, type Detail, type Method, type PullsConfig, type TimelineItem } from './api'
import { mergeRisk, reactionSign } from './model'
import { PrCheckoutDialog, HandoffMenu } from './PrCheckout'
import { PrArtifacts } from './PrArtifacts'
import { ReviewGuide } from '../claude-code/tab/ReviewGuide'
import { PrStack } from './PrStack'
import { PrFiles, headMoved, prRef, quickApprove } from './PrReview'
import { fixChecks, resolveConflicts } from './handoff'
import { t } from '../../../../shared/i18n'

const METHODS: { value: Method; label: string }[] = [{ value: 'squash', get label() { return t('Squash and merge') } }, { value: 'merge', get label() { return t('Create a merge commit') } }, { value: 'rebase', get label() { return t('Rebase and merge') } }]
const MERGE_ASK: Record<Method, string> = { squash: 'Squash and merge', merge: 'Merge', rebase: 'Rebase and merge' }
const REACTIONS = ['THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES']
const copy = (t: string): void => void navigator.clipboard.writeText(t).catch(() => {})
const ago = (iso: string): string => formatRelative(Date.parse(iso), Date.now())

/** Text prompt in a dialog, for a comment on close/reopen. */
function CommentDialog({ title, confirm, onDone, onClose }: { title: string; confirm: string; onDone(c: string): void; onClose(): void }) {
  const [c, setC] = useState('')
  return (
    <Dialog title={title} size="md" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button onClick={() => onDone(c)}>{confirm}</Button></>}>
      <textarea className="input" aria-label={t('Comment (optional)')} rows={4} autoFocus placeholder={t('Comment (optional)')} value={c} onChange={(e) => setC(e.target.value)} />
    </Dialog>
  )
}

/** Reaction chips and an add menu. gh does not say which reactions are the owner's own, so a chip pressed here toggles for the rest of this view. */
function Reactions({ id, groups, onReact }: { id: string; groups: TimelineItem['reactions']; onReact(id: string, content: string, on: boolean): void }) {
  const [mine, setMine] = useState<Set<string>>(() => new Set(groups.filter((g) => g.mine).map((g) => g.content)))
  const [extra, setExtra] = useState<Record<string, number>>({})
  const flip = (content: string) => { const on = !mine.has(content); setMine((m) => { const n = new Set(m); if (on) n.add(content); else n.delete(content); return n }); setExtra((x) => ({ ...x, [content]: (x[content] ?? 0) + (on ? 1 : -1) })); onReact(id, content, on) }
  const counts = new Map(groups.map((g) => [g.content, g.count]))
  const shown = [...new Set([...counts.keys(), ...mine])].filter((c) => (counts.get(c) ?? 0) + (extra[c] ?? 0) > 0)
  return (
    <div className="pr-react">
      {shown.map((c) => <Button key={c} size="sm" variant={mine.has(c) ? 'secondary' : 'ghost'} aria-pressed={mine.has(c)} onClick={() => flip(c)}>{reactionSign(c)} {(counts.get(c) ?? 0) + (extra[c] ?? 0)}</Button>)}
      <Select label={t('Add reaction')} value="" placeholder={t('React')} options={REACTIONS.filter((v) => !mine.has(v)).map((value) => ({ value, label: reactionSign(value) }))} onChange={(v) => flip(v)} />
    </div>
  )
}

function Item({ it, pr, onReact, onEdit }: { it: TimelineItem; pr: ReturnType<typeof prRef>; onReact(id: string, content: string, on: boolean): void; onEdit(it: TimelineItem): void }) {
  return (
    <div className="pr-item" data-dim={it.dismissed || it.minimized || undefined}>
      <div className="pr-item-head">
        <strong>{it.who || t('Someone')}</strong><span className="pr-meta">{it.kind} {ago(it.at)}</span>
        {it.bot && <span className="pr-badge">{t('bot')}</span>}{it.minimized && <span className="pr-badge">{t('resolved')}</span>}{it.dismissed && <span className="pr-badge" data-tone="warn">{t('dismissed')}</span>}
        {it.stale && <span className="pr-badge" data-tone="warn">{t('before the latest commits')}</span>}
        {it.kind === 'comment' && it.id && <Button size="sm" variant="ghost" onClick={() => onEdit(it)}>{t('Edit')}</Button>}
        {it.kind !== 'commit' && it.text && <HandoffMenu pr={pr} items={[{ who: it.who, body: it.text }]} />}
        {it.url && <a className="pr-meta pr-link" href={it.url} target="_blank" rel="noreferrer">{t('Open on GitHub')}</a>}
      </div>
      {it.text && <PlainMarkdown text={it.text} />}
      {it.id && it.kind !== 'commit' && <Reactions id={it.id} groups={it.reactions} onReact={onReact} />}
    </div>
  )
}

/** One pull request: summary (description, labels, reviewers, checks, change breakdown, comments), timeline, and owner-press actions. */
export function PrDetailView({ url, back, toast, go }: { url: string; back(): void; toast(m: string): void; go?(url: string): void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [cfg, setCfg] = useState<PullsConfig | null>(null)
  const [method, setMethod] = useState<Method>('squash')
  const [delBranch, setDelBranch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'summary' | 'files' | 'guide' | 'timeline' | 'artifacts'>('summary')
  const [goto, setGoto] = useState<{ path: string; n: number }>()
  const [newest, setNewest] = useState(true)
  const [showBots, setShowBots] = useState(true)
  const [showResolved, setShowResolved] = useState(false)
  const [showDismissed, setShowDismissed] = useState(false)
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null)
  const [preview, setPreview] = useState(false)
  const [comment, setComment] = useState<'close' | 'reopen' | null>(null)
  const [editComment, setEditComment] = useState<{ it: TimelineItem; text: string } | null>(null)
  const [checkout, setCheckout] = useState(false)
  const [hand, setHand] = useState('')
  const [opts, setOpts] = useState<{ labels: { name: string }[]; people: string[]; teams: string[] } | null>(null)
  const load = useCallback(() => pullsApi.view(url).then(setD).catch((e) => toast(errText(e))), [url, toast])
  useEffect(() => { void load(); void pullsApi.config().then((c) => setCfg({ ...c.config, repoMethods: { ...c.config.repoMethods, ...(c.projectMethods ?? {}) } })).catch(() => {}) }, [load]) // a project's own method wins over a repository's
  useEffect(() => { if (d && cfg) setMethod(cfg.repoMethods[d.repo] ?? cfg.mergeMethod) }, [d?.repo, cfg]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (d && !opts) void pullsApi.options(d.repo).then(setOpts).catch(() => setOpts({ labels: [], people: [], teams: [] })) }, [d?.repo]) // eslint-disable-line react-hooks/exhaustive-deps

  // Copy link (Mod+Shift+C) and copy number (Mod+Shift+K) while this pull request is open; the app's own Mod+Shift+C does not run here.
  useEffect(() => {
    if (!d) return
    const on = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || !['c', 'k'].includes(e.key.toLowerCase())) return
      e.preventDefault(); e.stopImmediatePropagation()
      copy(e.key.toLowerCase() === 'c' ? d.url : String(d.number)); toast(e.key.toLowerCase() === 'c' ? 'Link copied' : 'Number copied')
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [d, toast])

  const run = async (b: ActBody, ask?: string, danger = false, yes = t('Yes')) => {
    if ((b.action === 'merge' || b.action === 'auto-merge') && (await headMoved(url, toast))) return
    if (ask && !(await askConfirm({ title: ask, confirmLabel: yes, danger }))) return
    setBusy(true)
    const pinned = (b.action === 'merge' || b.action === 'auto-merge') && d?.sha ? { ...b, sha: d.sha } : b // a merge is for the head this page shows; GitHub refuses it when new commits landed
    try { await pullsApi.act(url, pinned); await load() } catch (e) { toast(errText(e)) } finally { setBusy(false) }
  }
  const guarded = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); await load() } catch (e) { toast(errText(e)) } finally { setBusy(false) } }
  const react = (id: string, c: string, on: boolean) => void pullsApi.react(id, c, on).catch((e) => toast(errText(e)))
  const items = useMemo(() => {
    const list = (d?.timeline ?? []).filter((t) => tab === 'timeline' || ((showBots || !t.bot) && (showResolved || !t.minimized) && (showDismissed || !t.dismissed)))
    return newest ? [...list].reverse() : list
  }, [d, tab, showBots, showResolved, showDismissed, newest])
  if (!d) return <Spinner />
  const open = d.state === 'open'
  const mergeable = d.checks === 'passed' && d.decision === 'approved' && d.mergeable !== 'conflicting' && !d.draft // Merge leads then, Approve until then
  const menu: MenuEntry[] = [
    { label: t('Copy link'), icon: 'copy', shortcut: forPlatform('⌘⇧C'), onSelect: () => copy(d.url) },
    { label: t('Copy number'), icon: 'copy', shortcut: forPlatform('⌘⇧K'), onSelect: () => copy(String(d.number)) },
    { label: t('Copy branch name'), icon: 'copy', onSelect: () => copy(d.head) },
    { label: t('Copy checkout command'), icon: 'copy', onSelect: () => copy(`gh pr checkout ${d.number} -R ${d.repo}`) },
    { label: t('Open on GitHub'), icon: 'branch', onSelect: () => void window.desktop.openExternal(d.url) },
    'sep',
    ...(open ? [
      d.autoMerge
        ? { label: t('Turn off auto-merge'), disabled: busy, onSelect: () => void run({ action: 'disable-auto' }) }
        : { label: t('Auto-merge'), disabled: busy || d.draft, onSelect: () => void run({ action: 'auto-merge', method, deleteBranch: delBranch }) },
      { label: d.draft ? t('Ready for review') : t('Convert to draft'), disabled: busy, onSelect: () => void run({ action: d.draft ? 'ready' : 'draft' }) },
      { label: t('Close'), disabled: busy, onSelect: () => setComment('close') },
      'sep' as const,
      { label: t('Update branch by merge'), onSelect: () => void run({ action: 'update-branch' }) },
      { label: t('Update branch by rebase'), onSelect: () => void run({ action: 'update-branch', rebase: true }) },
      { label: t('Remove from merge queue'), onSelect: () => void run({ action: 'dequeue', id: d.id }, `Remove #${d.number} from the merge queue?`) },
    ] : []),
    ...(d.state === 'merged' ? [{ label: t('Revert this pull request'), onSelect: () => void run({ action: 'revert', id: d.id }, `Open a pull request that reverts #${d.number}?`) }] : []),
    ...(d.state !== 'open' && !d.cross ? [{ label: `Delete branch ${d.head}`, danger: true, onSelect: () => void run({ action: 'delete-branch', branch: d.head }, `Delete the branch ${d.head} on GitHub?`, true) }] : []),
    ...(d.cross ? [{ label: t('Approve workflow runs from this fork'), onSelect: () => void run({ action: 'approve-workflows', sha: d.sha }, 'Approve the waiting workflow runs of this fork?') }] : []),
  ]
  const title = (label: string, list: string[], remove: (v: string) => void, add: { options: string[]; onAdd(v: string): void; label: string }) => (
    <div className="pr-bar">
      <strong>{label}</strong>
      {list.map((v) => <span key={v} className="pr-badge pr-tag">{v}<Button size="sm" variant="ghost" icon="x" className="pr-x" aria-label={`Remove ${v}`} onClick={() => remove(v)} /></span>)}
      {opts && add.options.length > 0 && <Combobox label={add.label} value="" options={add.options} onChange={(v) => v && add.onAdd(v)} />}
    </div>
  )
  const checks = d.checkRuns
  return (
    <>
      {comment && <CommentDialog title={comment === 'close' ? `Close #${d.number}` : `Reopen #${d.number}`} confirm={comment === 'close' ? 'Close' : 'Reopen'} onClose={() => setComment(null)} onDone={(c) => { const a = comment; setComment(null); void run({ action: a, ...(c.trim() ? { comment: c } : {}) }) }} />}
      {editComment && (
        <Dialog title={t('Edit comment')} size="md" onClose={() => setEditComment(null)} footer={<><Button variant="secondary" onClick={() => setEditComment(null)}>{t('Cancel')}</Button><Button disabled={!editComment.text.trim()} onClick={() => { const e = editComment; setEditComment(null); void guarded(() => pullsApi.editComment(e.it.id!, e.text)) }}>{t('Save')}</Button></>}>
          <textarea className="input" aria-label={t('Comment')} rows={8} value={editComment.text} onChange={(e) => setEditComment({ ...editComment, text: e.target.value })} />
        </Dialog>
      )}
      {checkout && <PrCheckoutDialog input={d.url} onClose={() => setCheckout(false)} />}
      {hand && <PrCheckoutDialog input={d.url} draft={hand} onClose={() => setHand('')} />}
      <div className="pr-head">
        <Button size="sm" variant="secondary" onClick={back}>{t('Back')}</Button>
        <div className="pr-head-name"><strong>{d.title} #{d.number}</strong><Badges r={d} /></div>
        <div className="pr-head-acts">
        {open && !d.host && <Button size="sm" variant={mergeable ? 'secondary' : 'primary'} disabled={busy} onClick={() => { void quickApprove(d, toast).then((ok) => { if (ok) void load() }) }}>{t('Approve')}</Button>}
        <Button size="sm" variant="secondary" onClick={() => setCheckout(true)}>{t('Check out')}</Button>
        <MenuTrigger label={t('More actions')} items={menu}>{(p) => <Button size="sm" variant="secondary" {...p}>{t('More')}</Button>}</MenuTrigger>
        </div>
      </div>
      <div className="pr-meta">{t('{repo}: {head} into {base} by {author}{v4}{v5}', { repo: d.repo, head: d.head, base: d.base, author: d.author, v4: d.autoMerge ? ' - auto-merge is on' : '', v5: d.mergeState && d.mergeState !== 'clean' ? ` - ${d.mergeState}` : '' })}</div>
      {!d.host && <PrStack d={d} method={method} go={go} toast={toast} onDone={() => void load()} />}
      {open && (
        <div className="pr-bar">
          <Select label={t('Merge method')} value={method} options={METHODS} onChange={(v) => setMethod(v as Method)} />
          <Switch label={t('Delete branch after')} showLabel checked={delBranch} onChange={setDelBranch} />
          <Button size="sm" variant={mergeable ? 'primary' : 'secondary'} disabled={busy || d.draft} onClick={() => void run({ action: 'merge', method, deleteBranch: delBranch }, `${mergeRisk(d)}${MERGE_ASK[method]} #${d.number} into ${d.base}${delBranch ? ' and delete the branch' : ''}?`, false, t('Merge'))}>{t('Merge')}</Button>
          {d.cross && <Switch label={t('Allow maintainer edits')} showLabel checked={d.maintainerEdits} onChange={(on) => void run({ action: 'maintainer-edits', on })} />}
        </div>
      )}
      {d.state === 'closed' && <div className="pr-bar"><Button size="sm" variant="secondary" disabled={busy} onClick={() => setComment('reopen')}>{t('Reopen')}</Button></div>}
      <SegmentedControl label={t('View')} value={tab} options={[{ value: 'summary', label: t('Summary') }, { value: 'files', label: t('Files changed') }, { value: 'guide', label: t('Guide') }, { value: 'timeline', label: t('Timeline') }, { value: 'artifacts', label: t('Artifacts') }]} onChange={(v) => { setGoto(undefined); setTab(v) }} />
      <div className="pr-body">
        {tab === 'files' ? <PrFiles d={d} toast={toast} goto={goto} onSubmitted={() => void load()} /> : tab === 'guide' ? <ReviewGuide k={`${url}@${d.sha ?? ''}`} load={() => pullsApi.guide(url)} write={() => pullsApi.writeGuide(url)} onOpen={(path) => { setGoto({ path, n: Date.now() }); setTab('files') }} /> : tab === 'artifacts' ? <PrArtifacts url={url} sha={d.sha} /> : tab === 'summary' ? (
          <>
            {editing ? (
              <div className="pr-edit">
                <input className="input" aria-label={t('Title')} maxLength={300} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <SegmentedControl label={t('Description mode')} value={preview ? 'preview' : 'write'} options={[{ value: 'write', label: t('Write') }, { value: 'preview', label: t('Preview') }]} onChange={(v) => setPreview(v === 'preview')} />
                {preview ? <PlainMarkdown text={editing.body} /> : <textarea className="input mono" aria-label={t('Description')} rows={10} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />}
                <div className="pr-bar">
                  <Button size="sm" disabled={busy || !editing.title.trim()} onClick={() => { const e = editing; void guarded(() => pullsApi.edit(url, { ...(e.title !== d.title ? { title: e.title } : {}), ...(e.body !== d.body ? { body: e.body } : {}) }).then(() => setEditing(null))) }}>{t('Save')}</Button>
                  <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
                </div>
              </div>
            ) : (
              <div className="pr-edit">
                {d.body ? <PlainMarkdown text={d.body} /> : <span className="pr-meta">{t('No description.')}</span>}
                <Reactions id={d.id} groups={d.reactions} onReact={react} />
                <div><Button size="sm" variant="secondary" onClick={() => { setEditing({ title: d.title, body: d.body }); setPreview(false) }}>{t('Edit title and description')}</Button></div>
              </div>
            )}
            {title('Labels', d.labels, (v) => void guarded(() => pullsApi.edit(url, { removeLabels: [v] })), { label: t('Add label'), options: (opts?.labels ?? []).map((l) => l.name).filter((n) => !d.labels.includes(n)), onAdd: (v) => void guarded(() => pullsApi.edit(url, { addLabels: [v] })) })}
            {title('Reviewers', d.reviewers, (v) => void guarded(() => pullsApi.edit(url, { removeReviewers: [v] })), { label: t('Add reviewer'), options: [...(opts?.people ?? []), ...(opts?.teams ?? [])].filter((n) => !d.reviewers.includes(n) && n !== d.author), onAdd: (v) => void guarded(() => pullsApi.edit(url, { addReviewers: [v] })) })}
            <div className="pr-bar">
              <strong>{t('Checks')}</strong>
              <PopoverTrigger label={t('Check details')} content={() => <div className="pr-hover">{checks.length === 0 ? <span className="pr-meta">{t('No checks.')}</span> : checks.map((c, i) => <div key={i} className="pr-meta">{c.url ? <a className="pr-link" href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}: {c.state || 'pending'}</div>)}</div>}>
                {(p) => <Button size="sm" variant="secondary" {...p}>{d.checks === 'none' ? t('No checks') : `${checks.filter((c) => /success|neutral|skipped/.test(c.state)).length} of ${checks.length} passed`}</Button>}
              </PopoverTrigger>
            </div>
            <div className="pr-bar">
              <HandoffMenu pr={prRef(d)} items={[]} label={t('Ask an agent')} extra={[
                ...(checks.some((c) => /fail|error|timed|cancel/.test(c.state)) ? [{ label: t('Fix failing checks'), onSelect: () => setHand(fixChecks(prRef(d), checks.filter((c) => /fail|error|timed|cancel/.test(c.state)))) }] : []),
                ...(d.mergeable === 'conflicting' || d.mergeState === 'dirty' ? [{ label: t('Resolve conflicts'), onSelect: () => setHand(resolveConflicts(prRef(d))) }] : []),
              ]} />
            </div>
            <div className="pr-bd" aria-label={t('Change breakdown')}>
              {(['code', 'tests', 'mocks', 'generated', 'docs'] as const).map((k) => <div key={k}><b>{d.breakdown[k]}</b><span className="pr-meta">{t('{k} lines', { k })}</span></div>)}
            </div>
            <div className="pr-bar">
              <strong>{t('Comments')}</strong>
              <Switch label={t('Bots')} showLabel checked={showBots} onChange={setShowBots} />
              <Switch label={t('Resolved')} showLabel checked={showResolved} onChange={setShowResolved} />
              <Switch label={t('Dismissed')} showLabel checked={showDismissed} onChange={setShowDismissed} />
              <Select label={t('Order')} value={newest ? 'new' : 'old'} options={[{ value: 'new', label: t('Newest first') }, { value: 'old', label: t('Oldest first') }]} onChange={(v) => setNewest(v === 'new')} />
            </div>
            <div className="pr-tl">{items.filter((t) => t.kind !== 'commit').map((it, i) => <Item key={i} pr={prRef(d)} it={it} onReact={react} onEdit={(x) => setEditComment({ it: x, text: x.text })} />)}</div>
          </>
        ) : (
          <>
            <div className="pr-bar"><Select label={t('Order')} value={newest ? 'new' : 'old'} options={[{ value: 'new', label: t('Newest first') }, { value: 'old', label: t('Oldest first') }]} onChange={(v) => setNewest(v === 'new')} /></div>
            <div className="pr-tl">{items.map((it, i) => <Item key={i} pr={prRef(d)} it={it} onReact={react} onEdit={(x) => setEditComment({ it: x, text: x.text })} />)}</div>
          </>
        )}
      </div>
          </>
  )
}
