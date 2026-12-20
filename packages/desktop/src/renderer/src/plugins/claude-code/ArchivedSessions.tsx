import type { CodeSession } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { notifyError } from '../../context'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { formatRelative } from '../../lib/format'
import { Banner, Button, Dialog, EmptyState, Skeleton, useNow } from '../../ui'
import { codeApi } from './api'
import { deleteSession } from './sessions/deleteSession'
import { t } from '../../../../shared/i18n'

/** Archived sessions match a search by title, project or engine (T3: title, project or environment). */
export const archivedMatch = (s: Pick<CodeSession, 'title' | 'engine' | 'branch'>, project: string, q: string): boolean => {
  const n = q.trim().toLowerCase()
  return !n || [s.title, project, s.engine ?? 'claude-code', s.branch ?? ''].some((x) => x.toLowerCase().includes(n))
}

/** Settings > Archive: every archived coding session, searchable, with Unarchive and Delete. An archived session takes no new messages. */
export function ArchivedSessions() {
  const now = useNow(60_000)
  const [list, setList] = useState<CodeSession[] | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [del, setDel] = useState<CodeSession | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => codeApi.archivedSessions().then(setList).catch((e) => { setList((l) => l ?? []); setErr(errText(e)) }), [])
  useEffect(() => { void load(); void codeApi.config().then((c) => setLabels(Object.fromEntries(c.repos.map((r) => [r.id, r.label])))).catch(() => undefined) }, [load])
  const rows = useMemo(() => (list ?? []).filter((s) => archivedMatch(s, labels[s.repoId] ?? s.repoId, q)).sort((a, b) => b.archivedAt! - a.archivedAt!), [list, labels, q])
  return (
    <section className="stack gap-3" aria-label={t('Archived sessions')} data-testid="archived-sessions">
      <SettingRow setting="archive.sessions" label={t('Archived sessions')} desc={t('Archived sessions are out of the Sessions list and search, and take no new messages from you, a Bot or a routine until you unarchive them.')}>
        <input className="input" type="search" placeholder={t('Search')} aria-label={t('Search archived sessions')} value={q} onChange={(e) => setQ(e.target.value)} />
      </SettingRow>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {list === null && <Skeleton lines={3} />}
      {list !== null && !rows.length && <EmptyState title={q.trim() ? t('No archived sessions match') : t('Nothing archived')} desc={q.trim() ? undefined : t('Archive a session from its ... menu in the Sessions list.')} />}
      <ul className="list compact">
        {rows.map((s) => (
          <li key={s.id} className="row gap" data-session={s.id}>
            <span className="grow stack">
              <span className="truncate item-title" title={s.title}>{s.title}</span>
              <span className="hint truncate">{[labels[s.repoId] ?? s.repoId, s.branch, `archived ${formatRelative(s.archivedAt!, now)}`].filter(Boolean).join(' · ')}</span>
            </span>
            <Button variant="ghost" size="sm" onClick={() => void codeApi.archive(s.id, false).then(load).catch(notifyError)}>{t('Unarchive')}</Button>
            <Button variant="ghost" size="sm" icon="trash" aria-label={`Delete ${s.title}`} onClick={() => setDel(s)} />
          </li>
        ))}
      </ul>
      {del && (
        <Dialog role="alertdialog" size="sm" title={`Delete "${del.title}"?`} onClose={() => setDel(null)} footer={<><Button variant="ghost" onClick={() => setDel(null)}>{t('Cancel')}</Button><Button variant="danger" onClick={() => void deleteSession(del.id).then(() => { setDel(null); void load() }).catch(notifyError)}>{t('Delete')}</Button></>}>
          <p>{t('The session and its transcript are removed. This cannot be undone. Its worktree folder and branch stay on disk.')}</p>
        </Dialog>
      )}
    </section>
  )
}
