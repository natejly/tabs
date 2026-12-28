import { useState } from 'react'
import { errText, req } from '../../api'
import { forgetChats } from '../../lib/chatCache'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button } from '../../ui'
import { localeTag, t } from '../../../../shared/i18n'

/** Which folder holds the data, and the others that could (server: plugins/backup/folder.ts). Absent for anyone but the owner at the computer Tabs runs on, and on an older server. */
export type DataFolderState = {
  root: string; fixed: boolean; next?: string; failed?: { root: string; why: string; at: number }; restart: 'app' | 'server'
  /** `at`: a backup was restored to it then. `used`: it was the data folder before. */
  others: { root: string; at?: number; made?: number; used?: boolean; away?: boolean }[]
}
type Other = DataFolderState['others'][number]
type Props = { folder: DataFolderState; onChange(f: DataFolderState): void }

const USE = '/api/apps/backup/use'
/** The server reads the whole database first and gives up after 10 minutes (ON_DEMAND_TIMEOUT_MS): its answer is waited for. A request that is given up on switches nothing. */
const CHECK_MS = 11 * 60_000
const ask = (root: string) => req<DataFolderState>('POST', USE, { root }, undefined, false, CHECK_MS)
/** Drops a switch that has not happened yet, and the note about one that failed. */
const forget = () => req<DataFolderState>('DELETE', USE)
const isBackup = (o: Other) => o.at !== undefined
const day = (o: Other) => new Date(o.made ?? o.at ?? 0).toLocaleString(localeTag())
/** This app started the server, so starting the app again is enough. */
const appRestarts = (f: DataFolderState) => f.restart === 'app' && !!window.desktop.relaunch

const relaunch = () => { forgetChats(); return window.desktop.relaunch!() }

/** What the owner agrees to, one point a line. */
function points(f: DataFolderState, o: Other): string[] {
  return [
    appRestarts(f) ? t('Tabs restarts now, and work in progress stops.') : t('Nothing changes until the Tabs server is restarted.'),
    o.used ? t('You get your data as it was when you left it. What was added since then is not in it.') : t('You get your data as it was when the backup was made. Anything newer is not in it.'),
    t('Your current data is not changed or deleted. It stays in {folder}, and you can go back to it on this page.', { folder: f.root }),
    t('Phones and computers paired after that time have to be paired again. Any you removed stay removed.'),
    t('Bots and routines carry on from that time, so they may repeat something they have already done.'),
    ...(o.used ? [] : [t('Extra Claude Code and Codex accounts are not in a backup. Sign in to them again after the switch.')]),
    o.away ? t('{folder} is on another drive. Connect it before you start Tabs, or Tabs opens your earlier data.', { folder: o.root }) : t('Tabs keeps its data in {folder} from then on, so do not move or delete it.', { folder: o.root }),
  ]
}

/** Shown first on the page: the last switch did not work. */
export function FolderNotice({ folder, onChange }: Props) {
  const [err, setErr] = useState<string | null>(null)
  const { failed } = folder
  return (
    <>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {failed && <Banner kind="warn" onDismiss={() => { setErr(null); forget().then(onChange, (e) => setErr(errText(e))) }}>{t('Tabs could not open {folder}: {why}', { folder: failed.root, why: failed.why })} {t('It opened {folder} instead, which is unchanged.', { folder: folder.root })}</Banner>}
    </>
  )
}

/** The restored backups, and the data used before one of them. */
export function DataFolders({ folder, onChange }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const { next } = folder, others = folder.others.filter((o) => o.root !== next)
  if (!others.length && !next) return null
  const fail = (e: unknown) => setErr(errText(e))
  const use = async (o: Other) => {
    const back = !isBackup(o), now = appRestarts(folder)
    const ok = await askConfirm({
      title: back ? t('Go back to your earlier data?') : t('Use the backup from {date}?', { date: day(o) }),
      body: <ul className="stack">{points(folder, o).map((p) => <li key={p}>{p}</li>)}</ul>,
      confirmLabel: !now ? t('Use at the next restart') : back ? t('Restart and go back') : t('Restart and use it'),
    })
    if (!ok) return
    setBusy(o.root); setErr(null)
    try {
      onChange(await ask(o.root))
      if (now) await relaunch()
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  return (
    <div className="stack gap-3">
      <strong>{t('Data folder')}</strong>
      <SettingRow label={t('In use now')} desc={folder.root} />
      {next && (
        <SettingRow label={t('Waiting for a restart')} desc={appRestarts(folder) ? t('Tabs opens {folder} when it starts again.', { folder: next }) : t('Restart the Tabs server to open {folder}, then quit Tabs and open it again.', { folder: next })}>
          <Button size="sm" onClick={() => { setErr(null); forget().then(onChange, fail) }}>{t('Cancel')}</Button>
          {appRestarts(folder) && <Button size="sm" variant="primary" onClick={() => void relaunch().catch(fail)}>{t('Restart Tabs')}</Button>}
        </SettingRow>
      )}
      {folder.fixed && <span className="hint">{t('TABS_DATA_ROOT sets this folder, so it cannot be changed here. To use a restored backup, set it to that folder and restart Tabs.')}</span>}
      {others.map((o) => (
        <SettingRow key={o.root} label={isBackup(o) ? t('Backup from {date}', { date: day(o) }) : t('Your earlier data')} desc={o.root}>
          {!folder.fixed && <Button size="sm" loading={busy === o.root} disabled={!!busy} onClick={() => void use(o)}>{isBackup(o) ? t('Use this backup') : t('Go back to this data')}</Button>}
        </SettingRow>
      ))}
      {busy && !others.some((o) => o.root === busy && o.used) && <span className="hint" role="status">{t('Checking that data first. This can take a few minutes.')}</span>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
    </div>
  )
}
