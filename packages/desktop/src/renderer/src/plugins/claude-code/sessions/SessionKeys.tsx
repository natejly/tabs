import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodeLinkedPr, CodeSession } from '@boathouse/protocol'
import { effective, chordOf } from '../../../../../shared/keybindings'
import { errText } from '../../../api'
import { notifyError, useApp } from '../../../context'
import { emit, on, requestCodeComposer } from '../../../lib/bus'
import { primeStartBox } from '../../../components/NewTabCoding'
import { Banner, Button, Dialog } from '../../../ui'
import { codeApi } from '../api'
import { ContinueDialog, openSession } from '../tab/Handoff'
import { copyPr, currentSessionId, markUnread, pinMany, regenTitles } from './actions'
import { isUnread } from './pills'
import { installJumpKeys } from './jumpKeys'
import { addCodingNeeds } from './needs'
import { t } from '../../../../../shared/i18n'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
/** Pull requests are written as https://host/owner/repo/pull/12 (also merge_requests, pullrequests). */
export const PR_URL = /^https:\/\/[\w.-]+\/[\w./-]+\/(?:pull|pulls|merge_requests|pullrequests|pullrequest)\/\d+$/

/** Link a pull request to a session by hand, or unlink one (T3's Link pull request to thread). The server also links an open PR that matches the session's branch by itself. */
export function LinkPrDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [list, setList] = useState<CodeLinkedPr[] | null>(null)
  const [url, setUrl] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void codeApi.linkedPrs(id).then(setList).catch((e) => { setList([]); setErr(errText(e)) }) }, [id])
  const run = (p: Promise<CodeLinkedPr[]>) => { setErr(null); p.then((l) => { setList(l); setUrl('') }).catch((e) => setErr(errText(e))) }
  const ok = PR_URL.test(url.trim())
  return (
    <Dialog size="sm" title={t('Link pull request')} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('Done')}</Button>}>
      <div className="stack gap-3" data-testid="link-pr">
        {(list ?? []).map((p) => (
          <div key={p.url} className="row gap"><span className="grow mono truncate" title={p.url}>{p.url.replace(/^https:\/\//, '')}</span><Button size="sm" variant="ghost" onClick={() => run(codeApi.unlinkPr(id, p.url))}>{t('Unlink')}</Button></div>
        ))}
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); if (ok) run(codeApi.linkPr(id, url.trim())) }}>
          <input className="grow mono" aria-label={t('Pull request link')} placeholder={t('https://github.com/owner/repo/pull/12')} value={url} onChange={(e) => setUrl(e.target.value)} autoFocus />
          <Button type="submit" size="sm" disabled={!ok}>{t('Link')}</Button>
        </form>
        <p className="hint">{t('An open pull request on the session\'s branch links itself. Paste a link here for any other.')}</p>
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** Headless, always mounted: the session chords (pin the open session, copy its pull request link or number) and the Link pull request and Continue on dialogs the palette and the row menu open. */
export function SessionKeys() {
  const { settings } = useApp()
  const rules = useRef(settings.keybindings ?? [])
  rules.current = settings.keybindings ?? []
  useEffect(() => addCodingNeeds(), [])
  useEffect(() => installJumpKeys(() => rules.current, MAC), [])
  const [linking, setLinking] = useState<string | null>(null)
  useEffect(() => on('code:link-pr', (d) => { const id = (d as { id?: string } | undefined)?.id ?? currentSessionId(); if (id) setLinking(id) }), [])
  const [moving, setMoving] = useState<CodeSession | null>(null)
  useEffect(() => on('code:continue', (d) => { const id = (d as { id?: string } | undefined)?.id; if (id) void codeApi.session(id).then(setMoving).catch(notifyError) }), [])
  const onKey = useCallback((e: KeyboardEvent) => {
    const k = chordOf(e, MAC)
    if (!k) return
    const eff = effective(rules.current)
    const id = (['pinthread', 'copypr', 'copyprnum', 'openeditor', 'wtthread', 'code:retitle', 'code:unread'] as const).find((c) => eff[c]?.key === k)
    const sid = id && currentSessionId()
    if (!id || !sid) return
    e.preventDefault()
    if (id === 'wtthread') { // T3 "New thread in this worktree": the start box opens on this session's project with its worktree picked (a session in the checkout itself opens it plain)
      void codeApi.sessions().then((l) => { const s = l.find((x) => x.id === sid); if (s) { primeStartBox({ repoId: s.repoId, engine: s.engine ?? 'claude-code', botId: s.agentId, ...(s.model ? { model: s.model } : {}), worktree: s.cwd }); requestCodeComposer(s.agentId) } })
    } else if (id === 'code:retitle' || id === 'code:unread') void codeApi.sessions().then((l) => { const s = l.find((x) => x.id === sid); if (s) return id === 'code:retitle' ? regenTitles([s], () => emit('code:update', { sessionId: sid })) : markUnread([s], !isUnread(s), () => emit('code:update', { sessionId: sid })) })
    else if (id === 'openeditor') emit('code:open-editor', { sessionId: sid })
    else if (id === 'pinthread') void codeApi.sessions().then((l) => { const s = l.find((x) => x.id === sid); return s && pinMany([s], !s.pinnedAt, () => undefined) })
    else void copyPr(sid, id === 'copypr' ? 'url' : 'number')
  }, [])
  useEffect(() => { window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [onKey])
  return (
    <>
      {linking && <LinkPrDialog id={linking} onClose={() => setLinking(null)} />}
      {moving && <ContinueDialog s={moving} start="machine" onClose={() => setMoving(null)} onDone={(_e, id) => { setMoving(null); if (id) openSession(id, moving.agentId, moving.title) }} />}
    </>
  )
}
