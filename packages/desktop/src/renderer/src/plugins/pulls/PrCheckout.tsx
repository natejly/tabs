// Check a pull request out into a thread, and hand a comment, a failing check or a conflict to an agent (T3 git-review-47, 48).
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { getDraft, setDraft } from '../../lib/composerDrafts'
import { Button, Dialog, MenuTrigger, Select, Spinner, type MenuEntry } from '../../ui'
import { codeApi } from '../claude-code/api'
import { openSession } from '../claude-code/tab/Handoff'
import { sessionDraftKey } from '../claude-code/tab/draftKey'
import { pullsApi } from './api'
import { addToChat, askAbout, fixComments, type PrRef, type Quoted } from './handoff'
import { t } from '../../../../shared/i18n'

/** "Work on this pull request": a PR address, #42 or `gh pr checkout 42`, a folder of that repository, and a new worktree or the current folder. `draft` lands in the new session's composer, unsent. */
export function PrCheckoutDialog({ input, draft, onClose }: { input: string; draft?: string; onClose(): void }) {
  const { toast } = useApp()
  const [text, setText] = useState(input)
  const [repos, setRepos] = useState<{ id: string; label: string; path: string }[] | null>(null)
  const [repoId, setRepoId] = useState('')
  const [ws, setWs] = useState<'new' | 'current'>('new')
  const [engines, setEngines] = useState<{ id: string; label: string }[]>([])
  const [engine, setEngine] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { let live = true; void pullsApi.prRepos(text).then((r) => { if (live) { setRepos(r); setRepoId((c) => (r.some((x) => x.id === c) ? c : r[0]?.id ?? '')) } }).catch(() => live && setRepos([])); return () => { live = false } }, [text])
  useEffect(() => { void codeApi.engines().then((e) => { const ok = e.filter((x) => x.ready); setEngines(ok.map((x) => ({ id: x.id, label: x.label }))); setEngine((c) => c || ok[0]?.id || '') }).catch(() => {}) }, [])
  const go = async () => {
    setBusy(true)
    try {
      const r = await codeApi.start({ repoId, engine: engine as never, pr: text, workspace: ws })
      if (draft) setDraft(sessionDraftKey(r.id), draft)
      openSession(r.id, r.agentId, r.title, true)
      onClose()
    } catch (e) { toast(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={t('Work on a pull request')} size="md" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button loading={busy} disabled={!text.trim() || !repoId || !engine} onClick={() => void go()}>{t('Check out')}</Button></>}>
      <div className="pr-edit">
        <input className="input" aria-label={t('Pull request')} autoFocus placeholder={t('Address, #42 or gh pr checkout 42')} value={text} onChange={(e) => setText(e.target.value)} />
        {repos === null ? <Spinner /> : repos.length === 0 ? <p className="hint">{t('No approved GitHub folder matches this pull request. Add the repository as a project first.')}</p>
          : <Select label={t('Folder')} value={repoId} options={repos.map((r) => ({ value: r.id, label: `${r.label} (${r.path})` }))} onChange={setRepoId} />}
        <Select label={t('Where')} value={ws} options={[{ value: 'new', label: t('A new worktree with its own thread') }, { value: 'current', label: t('Switch the current folder to the branch') }]} onChange={(v) => setWs(v as 'new' | 'current')} />
        <Select label={t('Agent')} value={engine} options={engines.map((e) => ({ value: e.id, label: e.label }))} onChange={setEngine} />
        {draft && <p className="hint">{t('A drafted message waits in the composer. Read it before you send.')}</p>}
      </div>
    </Dialog>
  )
}

/** Append text to the composer of a coding session (unsent), preferring one that already links this pull request. */
function AddToChatDialog({ pr, text, onClose }: { pr: PrRef; text: string; onClose(): void }) {
  const { toast } = useApp()
  const [list, setList] = useState<{ id: string; agentId: string; title: string; linked: boolean }[] | null>(null)
  const [sid, setSid] = useState('')
  useEffect(() => { void codeApi.sessions().then((all) => { const l = all.filter((s) => s.state !== 'stopped' && s.state !== 'failed').map((s) => ({ id: s.id, agentId: s.agentId, title: s.title, linked: !!s.linkedPrs?.some((p) => p.url === pr.url) })).sort((a, b) => Number(b.linked) - Number(a.linked)).slice(0, 40); setList(l); setSid(l[0]?.id ?? '') }).catch(() => setList([])) }, [pr.url])
  const add = () => {
    const s = list?.find((x) => x.id === sid); if (!s) return
    const k = sessionDraftKey(s.id); const cur = getDraft(k)
    setDraft(k, cur ? `${cur}\n\n${text}` : text)
    toast(`Added to the composer of "${s.title}"`); openSession(s.id, s.agentId, s.title, true); onClose()
  }
  return (
    <Dialog title={t('Add to chat')} size="sm" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button disabled={!sid} onClick={add}>{t('Add')}</Button></>}>
      {list === null ? <Spinner /> : list.length === 0 ? <p className="hint">{t('No coding session to add it to. Use "Fix in a thread" to start one on this pull request.')}</p>
        : <Select label={t('Session')} value={sid} options={list.map((s) => ({ value: s.id, label: `${s.title}${s.linked ? ' (linked to this pull request)' : ''}` }))} onChange={setSid} />}
    </Dialog>
  )
}

/** One button for the hand-off choices on a set of comments (or the whole PR when `items` is empty). */
export function HandoffMenu({ pr, items, label = 'Hand to agent', extra = [] }: { pr: PrRef; items: Quoted[]; label?: string; extra?: MenuEntry[] }) {
  const [dlg, setDlg] = useState<{ kind: 'chat'; text: string } | { kind: 'thread'; text: string } | null>(null)
  const entries: MenuEntry[] = [
    ...(items.length ? [{ label: t('Add to chat'), onSelect: () => setDlg({ kind: 'chat', text: addToChat(pr, items) }) }, { label: t('Fix in a thread'), onSelect: () => setDlg({ kind: 'thread', text: fixComments(pr, items) }) }] : []),
    { label: t('Ask a question'), onSelect: () => setDlg({ kind: 'thread', text: askAbout(pr, items) }) },
    ...extra,
  ]
  return (
    <>
      <MenuTrigger label={label} items={entries}>{(p) => <Button size="sm" variant="ghost" {...p}>{label}</Button>}</MenuTrigger>
      {dlg?.kind === 'chat' && <AddToChatDialog pr={pr} text={dlg.text} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'thread' && <PrCheckoutDialog input={pr.url} draft={dlg.text} onClose={() => setDlg(null)} />}
    </>
  )
}
