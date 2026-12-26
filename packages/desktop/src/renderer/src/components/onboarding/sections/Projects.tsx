import { useState } from 'react'
import { api, errText } from '../../../api'
import { Banner, Button, Checkbox } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { conversationsText, groupProjects, lastUsed, matching, readyText, resultLines, type ImportProject, type ImportResult } from './projectsLogic'
import { createShared } from './shared'
import type { SetupSection } from './types'
import './sections.css'

/** A scan reads every conversation folder, so the list is shared and only reloaded when asked. */
const scan = createShared(async () => (await api.importScan()).projects)
/** Kept past a closed row, so what was added stays on the page. */
let added = 0
const SEARCH_FROM = 8

function Body({ onDone }: { onDone(): void }) {
  const { data: rows, error } = scan.use()
  const [picked, setPicked] = useState<Set<string> | null>(null) // null: still the suggested ones
  const [review, setReview] = useState(false)
  const [query, setQuery] = useState('')
  const [chats, setChats] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [err, setErr] = useState('')
  const picks = (rows ?? []).filter((r) => (picked ? picked.has(r.path) : r.preselected)).map((r) => r.path)
  const set = new Set(picks)
  const toggle = (path: string, on: boolean) => { const n = new Set(set); if (on) n.add(path); else n.delete(path); setPicked(n) }
  const run = async (paths: string[], withChats: boolean) => {
    setBusy(true); setErr('')
    try {
      const r = await api.importProjects(paths, withChats)
      added += r.added.length
      setResult(r); setPicked(null); setReview(false)
      await scan.refresh()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const row = (r: ImportProject) => (
    <li key={r.path} className="sec-project">
      <Checkbox checked={set.has(r.path)} disabled={busy} onChange={(on) => toggle(r.path, on)}
        label={<span className="sec-project-text"><b>{r.label}</b><span className="sec-note">{conversationsText(r.conversations)} · {lastUsed(r.lastUsedAt)}</span><span className="sec-note sec-path">{r.path}</span></span>} />
    </li>
  )
  const more = result?.conversations?.more ?? []
  return (
    <div className="sec-body">
      {error && <Banner kind="error" onRetry={() => void scan.refresh()}>{error}</Banner>}
      {result && (
        <div className="sec-result" role="status">
          {resultLines(result).map((l) => <p key={l}>{l}</p>)}
          {more.length > 0 && <Button size="sm" loading={busy} onClick={() => void run(more, true)}>{t('Bring the next batch')}</Button>}
        </div>
      )}
      {!rows ? (!error && <p className="sec-note" role="status">{t('Looking for projects...')}</p>) : rows.length > 0 && (
        <>
          <div className="sec-head">
            <b role="status">{picks.length ? readyText(picks.length) : t('Pick the projects to add.')}</b>
            <Button size="sm" variant="ghost" aria-expanded={review} onClick={() => setReview(!review)}>{review ? t('Hide') : t('Review all {n}', { n: rows.length })}</Button>
          </div>
          {review && (
            <fieldset className="sec-review" disabled={busy}>
              {rows.length > SEARCH_FROM && <input type="search" aria-label={t('Search projects')} placeholder={t('Search projects')} value={query} onChange={(e) => setQuery(e.target.value)} />}
              <div className="sec-head">
                <span className="sec-note">{t('{n} of {total} selected', { n: picks.length, total: rows.length })}</span>
                <span className="sec-actions">
                  <Button size="sm" variant="ghost" disabled={picks.length === rows.length} onClick={() => setPicked(new Set(rows.map((r) => r.path)))}>{t('Select all')}</Button>
                  <Button size="sm" variant="ghost" disabled={!picks.length} onClick={() => setPicked(new Set())}>{t('Select none')}</Button>
                </span>
              </div>
              <ul className="sec-list sec-scroll" aria-label={t('Projects found')}>
                {groupProjects(matching(rows, query)).map((g) => g.rows.length === 1 ? row(g.rows[0]!) : (
                  <li key={g.key}><span className="sec-group">{g.name}</span><ul className="sec-list sec-sub" aria-label={g.name}>{g.rows.map(row)}</ul></li>
                ))}
                {!matching(rows, query).length && <li className="sec-note">{t('No project matches.')}</li>}
              </ul>
            </fieldset>
          )}
          <Checkbox checked={chats} disabled={busy} onChange={setChats} label={t('Also bring recent conversations (last 30 days; nothing runs)')} />
        </>
      )}
      {err && <p className="sec-bad" role="alert">{err}</p>}
      <div className="sec-actions">
        {!!rows?.length && (picks.length > 0 || review) && <Button size="sm" variant="primary" loading={busy} disabled={!picks.length} onClick={() => void run(picks, chats)}>{picks.length === 1 ? t('Add 1 project') : t('Add {n} projects', { n: picks.length })}</Button>}
        {result && <Button size="sm" onClick={onDone}>{t('Done')}</Button>}
      </div>
    </div>
  )
}

export const projects: SetupSection = {
  id: 'projects',
  order: 30,
  title: () => t('Projects'),
  desc: () => t('Add folders you used with Claude Code or Codex.'),
  action: () => t('Review'),
  needsAgent: true,
  useStatus: () => {
    const { data, error } = scan.use()
    if (added) return { done: true, text: added === 1 ? t('1 added') : t('{n} added', { n: added }) }
    if (!data) return { done: false, ...(error ? {} : { text: t('Looking...') }) }
    const n = data.filter((r) => r.preselected).length
    return { done: false, hidden: !data.length, ...(n ? { text: readyText(n) } : {}) }
  },
  Body,
}
