import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Agent, CodeSession, CodeStartReq, NativeListing, NativeSession, NativeTranscript } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../../api'
import { notifyError, useApp } from '../../../context'
import { formatRelative } from '../../../lib/format'
import { askConfirm, Button, EmptyState, Select, Skeleton, useNow } from '../../../ui'
import { codeApi, type TerminalRow } from '../api'
import { tabApi } from '../tab/api'
import { t } from '../../../../../shared/i18n'

const WHO = { 'claude-code': 'Claude Code', codex: 'Codex' } as const
const key = (s: Pick<NativeSession, 'engine' | 'id'>) => `${s.engine}:${s.id}`

/** "Continue the most recent conversation": a Claude Code session in the checkout itself that picks up the folder's latest conversation (as a fork; the original is never appended to). */
export const continueLatestReq = (repoId: string, confirm = false): CodeStartReq => ({ repoId, engine: 'claude-code', workspace: 'current', prompt: 'Continue.', cc: { continueLatest: true }, ...(confirm ? { confirm: true } : {}) })

/**
 * Import: the owner's own Claude Code and Codex sessions for an approved repo, listed read-only. A preview shows the transcript as plain text (everything in it is
 * untrusted data, already cleaned by the server, and drawn as text only). Adopt makes a Boathouse session that resumes it in its own history; nothing runs until you write to it.
 */
export function ImportPane({ agent, onBack, onOpen }: { agent: Agent; onBack(): void; onOpen(s: Pick<CodeSession, 'id' | 'title'>): void }) {
  const now = useNow(60_000)
  const { toast } = useApp()
  const [repos, setRepos] = useState<{ value: string; label: string }[] | null>(null)
  const [repo, setRepo] = useState('')
  const [list, setList] = useState<NativeListing | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [view, setView] = useState<NativeTranscript | 'loading' | 'failed' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { void codeApi.config().then((c) => { const r = c.repos.map((x) => ({ value: x.id, label: x.label })); setRepos(r); setRepo((cur) => cur || r[0]?.value || '') }).catch(() => setRepos([])) }, [])
  const [all, setAll] = useState<(TerminalRow & { adopted?: string; messages: number })[] | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { void codeApi.allSessions().then(setAll).catch(() => setAll([])) }, [])
  // Any Claude Code session on this computer, any folder: an unapproved folder is approved by this click (asked first), then it opens to resume as a copy.
  const resumeAny = async (r: TerminalRow & { adopted?: string }) => {
    if (r.adopted) { codeApi.session(r.adopted).then(onOpen).catch(notifyError); return }
    setBusy(`a:${r.id}`)
    try {
      let repoId = r.repo?.id
      if (!repoId) {
        if (!(await askConfirm({ title: t('Approve this folder?'), body: `${r.cwd} is not an approved project yet. Approving lets Bots start coding sessions there.`, confirmLabel: t('Approve and resume') }))) return
        repoId = (await codeApi.addRepo(r.cwd)).repoId
      }
      const a = await codeApi.adopt(r.engine, r.id, repoId, agent.id)
      if (a.warning) toast(a.warning, { ms: 12_000 })
      onOpen(a.session)
    } catch (e) { notifyError(e) } finally { setBusy(null) }
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const allShown = (all ?? []).filter((r) => words.every((w) => `${r.title} ${r.cwd} ${r.branch ?? ''}`.toLowerCase().includes(w))).slice(0, 60)
  const [terms, setTerms] = useState<TerminalRow[]>([])
  useEffect(() => { void codeApi.terminalSessions().then(setTerms).catch(() => setTerms([])) }, [])
  // A terminal run in a folder not yet approved: the owner's click here is the approval (the same one-time Allow a Bot's start asks for), then it is handed over like any other.
  const handTerm = async (r: TerminalRow) => {
    setBusy(`t:${r.id}`)
    try {
      let repoId = r.repo?.id
      if (!repoId) {
        if (!(await askConfirm({ title: t('Approve this folder?'), body: `${r.cwd} is not an approved project yet. Approving lets Bots start coding sessions there. Hand this terminal session to ${agent.name} too?`, confirmLabel: t('Approve and hand over') }))) return
        repoId = (await codeApi.addRepo(r.cwd)).repoId
      }
      const a = await codeApi.adopt(r.engine, r.id, repoId, agent.id)
      await tabApi.addBot(a.session.id, agent.id)
      toast(a.warning ?? 'Handed over. It continues as a copy: the terminal will not see the Bot\'s messages.', { ms: 12_000 })
      onOpen(a.session)
    } catch (e) { notifyError(e) } finally { setBusy(null) }
  }
  const load = useCallback(() => {
    if (!repo) return
    setList(null); setErr(null); setOpen(null)
    codeApi.nativeSessions(repo).then(setList).catch((e) => setErr(e instanceof Error ? e.message : 'Could not read the sessions'))
  }, [repo])
  useEffect(load, [load])
  const preview = (s: NativeSession) => {
    if (open === key(s)) { setOpen(null); return }
    setOpen(key(s)); setView('loading')
    codeApi.nativeTranscript(s.engine, s.id).then(setView).catch(() => setView('failed'))
  }
  // Hand to Bot: the same adopt, then the owner's own add-Bot route, so this Bot can read and steer it.
  const adopt = (s: NativeSession, hand = false) => {
    setBusy(key(s))
    codeApi.adopt(s.engine, s.id, repo, agent.id).then(async (r) => { if (hand) await tabApi.addBot(r.session.id, agent.id); if (r.warning) toast(r.warning, { ms: 12_000 }); onOpen(r.session) }).catch(notifyError).finally(() => setBusy(null))
  }
  const continueLatest = async () => {
    setBusy('continue')
    try {
      const go = (confirm: boolean) => codeApi.start(continueLatestReq(repo, confirm))
      const r = await go(false).catch(async (e) => { // low memory: the same "start anyway" the start box offers
        if (!/start anyway/.test(errText(e)) || !(await askConfirm({ title: t('Start anyway?'), body: errText(e), confirmLabel: t('Start anyway') }))) throw e
        return go(true)
      })
      onOpen({ id: r.id, title: r.title })
    } catch (e) { notifyError(e) } finally { setBusy(null) }
  }
  const sessions = list?.sessions ?? []
  const ccOk = !!list?.engines['claude-code']
  const ccAny = sessions.some((s) => s.engine === 'claude-code')
  return (
    <div className="ss" data-testid="import-pane">
      <div className="ss-top">
        <Button variant="ghost" size="sm" icon="chevron" className="ss-back" onClick={onBack} aria-label={t('Back to coding')}>{t('Coding')}</Button>
        <h3 className="pane-title">{t('Import from Claude Code / Codex')}</h3>
        <p className="hint">{t('Sessions you already ran in a terminal. You choose which to bring in; they keep their own history and run here only when you write to them.')}</p>
        {repos && repos.length > 0 && <Select label={t('Project')} value={repo} options={repos} onChange={setRepo} />}
        {list && ccOk && (
          <Button size="sm" className="ss-continue" data-testid="import-continue" loading={busy === 'continue'} disabled={!ccAny}
            tip={ccAny ? `A new Claude Code session in ${list.repo.label} that picks up your latest conversation there, as a copy` : `No Claude Code conversation in ${list.repo.label} yet`}
            onClick={() => void continueLatest()}>{t('Continue the most recent conversation')}</Button>
        )}
      </div>
      {repos && !repos.length && <EmptyState title={t('No approved project yet')} desc={`Approve a repo first (your Bot asks, or add one in ${SETTINGS_PATHS.claudeCode}), then its earlier sessions show up here.`} />}
      {err && <p className="hint" role="alert">{err}</p>}
      {repo && !list && !err && <Skeleton lines={4} />}
      {list && !sessions.length && <EmptyState title={t('No earlier sessions found')} desc={`Nothing from Claude Code or Codex was run inside ${list.repo.label}.`} />}
      {terms.length > 0 && (
        <ul className="list compact" data-testid="import-terminals" aria-label={t('Running in a terminal')}>
          {terms.map((r) => (
            <li key={`${r.engine}:${r.id}`} className="item-col pane-tile ss-imp" data-terminal={r.id}>
              <div className="ss-imp-head">
                <span className="ss-main">
                  <span className="truncate item-title" title={r.title}>{r.title}</span>
                  <span className="hint truncate">{[WHO[r.engine], r.repo?.label ?? r.cwd, r.branch, r.running ? 'running in a terminal now' : formatRelative(r.updatedAt, now), 'the Bot continues a copy; the terminal will not see its messages'].filter(Boolean).join(' · ')}</span>
                </span>
                <Button size="sm" variant="primary" data-testid="terminal-hand" loading={busy === `t:${r.id}`} onClick={() => void handTerm(r)}>{t('Hand to {name}', { name: agent.name })}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ul className="list compact" data-testid="import-list">
        {sessions.map((s) => (
          <li key={key(s)} className="item-col pane-tile ss-imp" data-native={s.id} data-engine={s.engine}>
            <div className="ss-imp-head">
              <span className="ss-main">
                <span className="truncate item-title" title={s.title}>{s.title}</span>
                <span className="hint truncate">{[WHO[s.engine], s.branch, `${s.messages}${s.approx ? '+' : ''} ${s.messages === 1 ? 'message' : 'messages'}`, formatRelative(s.updatedAt, now), ...(s.recent ? ['active a moment ago: it continues as a copy'] : [])].join(' · ')}</span>
              </span>
              <Button variant="ghost" size="sm" aria-expanded={open === key(s)} onClick={() => preview(s)}>{open === key(s) ? t('Hide') : t('Preview')}</Button>
              {s.adopted
                ? <Button size="sm" onClick={() => void codeApi.session(s.adopted!).then(onOpen).catch(notifyError)}>{t('Open')}</Button>
                : <><Button size="sm" data-testid="import-hand" disabled={busy === key(s) || !list!.engines[s.engine]} tip={`Import it and let ${agent.name} read and steer it`} onClick={() => adopt(s, true)}>{t('Hand to Bot')}</Button><Button size="sm" variant="primary" loading={busy === key(s)} disabled={!list!.engines[s.engine]} tip={list!.engines[s.engine] ? undefined : `${WHO[s.engine]} is not available`} onClick={() => adopt(s)}>{t('Adopt')}</Button></>}
            </div>
            {open === key(s) && (
              <div className="ss-view" data-testid="import-transcript" aria-label={t('Transcript preview')}>
                {view === 'loading' && <Skeleton lines={3} />}
                {view === 'failed' && <p className="hint">{t('Could not read that transcript.')}</p>}
                {view && typeof view === 'object' && (
                  <>
                    {view.hidden > 0 && <p className="hint">{t('{hidden} earlier messages not shown.', { hidden: view.hidden })}</p>}
                    {view.messages.map((m, i) => (
                      <div key={i} className="ss-msg" data-role={m.role}><span className="ss-role">{m.role === 'user' ? t('You') : WHO[s.engine]}</span><pre>{m.text}</pre></div>
                    ))}
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <h4 className="pane-title" id="import-all-h">{t('All Claude sessions on this computer')}</h4>
      <input className="input" type="search" placeholder={t('Search by title or folder')} aria-label={t('Search all Claude sessions')} value={q} onChange={(e) => setQ(e.target.value)} />
      {!all && <Skeleton lines={3} />}
      {all && !allShown.length && <p className="hint">{all.length ? t('No session matches.') : t('No Claude Code sessions found on this computer.')}</p>}
      <ul className="list compact" data-testid="import-all" aria-labelledby="import-all-h">
        {allShown.map((r) => (
          <li key={`${r.engine}:${r.id}`} className="item-col pane-tile ss-imp" data-any={r.id}>
            <div className="ss-imp-head">
              <span className="ss-main">
                <span className="truncate item-title" title={r.title}>{r.title}</span>
                <span className="hint truncate" title={r.cwd}>{[r.repo?.label ?? r.cwd, r.branch, `${r.messages} ${r.messages === 1 ? 'message' : 'messages'}`, formatRelative(r.updatedAt, now)].filter(Boolean).join(' · ')}</span>
              </span>
              <Button size="sm" variant={r.adopted ? 'secondary' : 'primary'} data-testid="import-any" loading={busy === `a:${r.id}`} tip={r.adopted ? undefined : 'Continue it here as a copy; the original is never changed'} onClick={() => void resumeAny(r)}>{r.adopted ? t('Open') : t('Resume')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
