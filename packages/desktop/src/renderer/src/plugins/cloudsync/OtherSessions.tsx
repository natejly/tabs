import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { useViewActive } from '../../components/KeepAlive'
import { formatRelative } from '../../lib/format'
import { ApiError } from '../../lib/net'
import { Banner, Button, Dialog, Skeleton, useNow } from '../../ui'
import { t } from '../../../../shared/i18n'
import { openCode } from '../claude-code/sessions/openCode'
import { isRemoteServer } from '../claude-code/FolderBrowser'
import { cloudApi, type CloudSession, type CloudSessionDetail, type NeedsFolder } from './api'
import './cloudsync.css'

const needsFolder = (e: unknown): NeedsFolder | null => (e instanceof ApiError && e.status === 409 && (e.body as Partial<NeedsFolder> | undefined)?.needsFolder ? (e.body as NeedsFolder) : null)

const who = (w: CloudSessionDetail['lines'][number]['who']): string => (w === 'owner' ? t('You') : w === 'assistant' ? t('Assistant') : w === 'bot' ? t('Bot') : t('Note'))

/** A read-only copy of a session that lives on another computer; continuing it makes a new session here. */
function Sheet({ s, botId, onClose }: { s: CloudSession; botId: string; onClose(): void }) {
  const [full, setFull] = useState<CloudSessionDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ask, setAsk] = useState<NeedsFolder | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void cloudApi.session(s.id).then(setFull).catch((e) => setErr(errText(e))) }, [s.id])
  const here = full?.here ?? s.here

  const open = (id: string) => { onClose(); openCode({ id, title: s.title }, botId) }
  const pickAndContinue = async (need: NeedsFolder) => {
    // The native dialog sees this computer's disk, which is no help when the server runs on another one.
    if (await isRemoteServer()) { setErr(t('Add {project} as a project on your server computer, then try again.', { project: need.project })); return }
    const path = await window.desktop.pickFolder().catch(() => null)
    if (path) open((await cloudApi.continueHere(s.id, path)).sessionId)
  }
  const go = async () => {
    setBusy(true); setErr(null)
    try {
      if (ask) await pickAndContinue(ask)
      else {
        try { open((await cloudApi.continueHere(s.id)).sessionId) } catch (e) {
          const need = needsFolder(e)
          if (!need) throw e
          setAsk(need)
          await pickAndContinue(need)
        }
      }
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Dialog size="lg" title={s.title} onClose={onClose}
      footer={<Button variant="primary" loading={busy} onClick={() => void go()}>{here ? t('Open') : ask ? t('Choose folder') : t('Continue here')}</Button>}>
      <p className="hint">{[s.project, s.branch, t('on {device}', { device: s.device }), formatRelative(s.updatedAt, Date.now())].filter(Boolean).join(' · ')}</p>
      {s.running && <p className="hint">{t('Still running there, so this copy may be behind.')}</p>}
      {ask && <Banner kind="info">{t('No project here matches {project}. Choose its folder on this computer.', { project: ask.project })}</Banner>}
      {err && <Banner kind="error">{err}</Banner>}
      {!full && !err && <Skeleton lines={4} />}
      {full && (
        <ol className="tc-lines" data-testid="tc-lines" aria-label={t('Transcript')} tabIndex={0}>
          {(full.lines.length ? full.lines : [{ who: 'owner' as const, text: full.prompt }]).map((l, i) => (
            <li key={i} data-who={l.who}><span className="hint">{who(l.who)}</span><span className="pre-wrap">{l.text}</span></li>
          ))}
        </ol>
      )}
    </Dialog>
  )
}

/** The foot of the coding Sessions panel: what is synced from your other computers, folded until asked for. */
export function OtherSessions({ agentId }: { agentId?: string }) {
  const viewActive = useViewActive()
  const now = useNow(30_000)
  const [rows, setRows] = useState<CloudSession[]>([])
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState<CloudSession | null>(null)
  const live = useRef(true)
  const load = useCallback(async () => {
    try {
      const st = await cloudApi.get()
      const list = st.connected ? await cloudApi.sessions() : []
      if (live.current) setRows(list)
    } catch (e) {
      // Refused (no such plugin, signed out there) hides the group; a dropped connection keeps what was shown.
      if (live.current && e instanceof ApiError && e.status >= 400 && e.status < 500) setRows([])
    }
  }, [])
  useEffect(() => {
    if (!viewActive) return
    live.current = true
    void load()
    const h = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30_000)
    return () => { live.current = false; clearInterval(h) }
  }, [viewActive, load])
  if (!agentId) return null
  return (
    <>
      {rows.length > 0 && (
        <section className="pane-section ss-group" aria-label={t('On your other computers')} data-testid="tc-others">
          <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={open} data-testid="tc-others-toggle" onClick={() => setOpen((v) => !v)}>{t('On your other computers · {length}', { length: rows.length })}</Button>
          {open && (
            <ul className="list compact">
              {rows.map((s) => (
                <li key={s.id} className="item-col pane-tile">
                  <Button variant="ghost" className="pane-row ss-row" data-testid="tc-other" onClick={() => setSheet(s)}>
                    <span className="ss-main">
                      <span className="truncate item-title">{s.title}</span>
                      <span className="tc-meta truncate">{[s.project, s.device, formatRelative(s.updatedAt, now)].filter(Boolean).join(' · ')}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {sheet && <Sheet s={sheet} botId={agentId} onClose={() => { setSheet(null); void load() }} />}
    </>
  )
}
