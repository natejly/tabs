import { useRef, useState } from 'react'
import { errText, req } from '../../api'
import { Banner, Button, Checkbox, Modal } from '../../ui'
import { t, tn } from '../../../../shared/i18n'
import { firstPicks, shareSite, type CsvPreview } from './lib'

const MAX_FILE = 5 * 1024 * 1024 // the server's limit too
const SHOWN = 300, SEARCH_FROM = 10

/** Hands the file itself to the server: this window never reads what is in it. Chromium refuses a file that changed since it was chosen, which would look like a lost connection, so that is asked first. */
async function send<T>(path: string, file: File): Promise<T> {
  try { await file.slice(0, 1).arrayBuffer() } catch { throw new Error(t('That file was changed or moved. Choose it again.')) }
  return req<T>('POST', path, undefined, { type: 'text/csv', data: file })
}

/** Settings > Safety > Secrets > "Import logins…": choose a password manager's CSV, see its sites and accounts and pick, then save. A password is never shown. */
export function ImportLogins({ onClose, onImported }: { onClose(): void; onImported(): void }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [found, setFound] = useState<CsvPreview | null>(null)
  const [on, setOn] = useState<ReadonlySet<number>>(new Set())
  const [q, setQ] = useState('')
  const [added, setAdded] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const choose = (f: File) => run(async () => {
    setFound(null); setQ('')
    if (f.size > MAX_FILE) throw new Error(t('That file is too large to be a password export (5 MB at most).'))
    const p = await send<CsvPreview>('/api/vault/import/preview', f)
    setFile(f); setFound(p); setOn(firstPicks(p))
  })
  const save = () => run(async () => {
    const r = await send<{ added: number }>(`/api/vault/import?pick=${[...on].join(',')}`, file!)
    setAdded(r.added); onImported()
  })
  const find = q.trim().toLowerCase()
  const rows = (found?.logins ?? []).filter((l) => !find || [l.name, l.username, ...l.sites].some((x) => x.toLowerCase().includes(find)))
  const ticked = rows.filter((l) => on.has(l.i)).length
  const set = (ids: number[], v: boolean) => setOn((s) => { const n = new Set(s); for (const i of ids) if (v) n.add(i); else n.delete(i); return n })
  const again = <Button disabled={busy} loading={busy && !found} variant={found ? 'secondary' : 'primary'} onClick={() => input.current?.click()}>{found ? t('Choose another file…') : t('Choose CSV file…')}</Button>
  const remind = <Banner kind="warn">{t('Now delete {file}: anyone who opens it can read your passwords. Empty the Trash too, and remove any copy in your mail or cloud folders.', { file: file?.name })}</Banner>
  return (
    <Modal title={t('Import logins')} onClose={onClose} dismissable={!busy} footer={added !== null ? <Button variant="primary" onClick={onClose}>{t('Done')}</Button> : <>
      <Button disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
      {again}
      {found && found.logins.length > 0 && <Button variant="primary" disabled={!on.size || on.size > found.room} loading={busy} onClick={() => void save()}>{tn(on.size, 'Import {n} login', 'Import {n} logins')}</Button>}
    </>}>
      <input ref={input} type="file" accept=".csv,.txt,.tsv,text/csv" hidden data-testid="vault-csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f) }} />
      {err && <Banner kind="error" onDismiss={() => setErr('')}>{err}</Banner>}
      {added !== null ? (
        <>
          <p role="status">{tn(added, '{n} login saved.', '{n} logins saved.')} {t('Each is typed only into its own sites, and you are asked each time. Bots with Vault on can use them.')}</p>
          {shareSite((found?.logins ?? []).filter((l) => on.has(l.i))) && <p className="hint">{t('Some are for the same site. Give them clear names with Edit under Secrets, so your Bots know which one to use.')}</p>}
          {remind}
        </>
      ) : !found ? (
        <>
          <p>{t('Export your passwords as a CSV file from Chrome, 1Password, Bitwarden, LastPass or iCloud Keychain, then choose it here. You see the sites first and pick which to save.')}</p>
          <p className="hint">{t('The file holds your passwords as plain text, so delete it when you are done. Notes and one-time codes are not imported.')}</p>
        </>
      ) : (
        <>
          <div className="stack" role="status">
            <strong>{found.logins.length ? tn(found.logins.length, '{n} new login in {file}', '{n} new logins in {file}', { file: file?.name }) : t('Nothing new in {file}', { file: file?.name })}</strong>
            {found.duplicates > 0 && <span className="hint">{t('{n} left out: already saved, or in the file twice.', { n: found.duplicates })}</span>}
            {found.archived > 0 && <span className="hint">{t('{n} left out: archived in your password manager.', { n: found.archived })}</span>}
            {found.skipped > 0 && <span className="hint">{t('{n} left out: no website or password, or the row could not be read.', { n: found.skipped })}</span>}
            {found.changed.length > 0 && <span className="hint">{t('Saved before with a different password, and left as they are: {names}. If the new one is right, use Edit under Secrets, then Replace, and type the username again too.', { names: found.changed.join(', ') })}</span>}
          </div>
          {!found.logins.length && remind}
          {found.guessed && <Banner kind="warn">{t('This file is not in the usual encoding (UTF-8), so accented letters in a password may be wrong. Export it again without opening it in a spreadsheet.')}</Banner>}
          {found.logins.length > found.room && <Banner kind="warn">{t('Secrets has room for {n} more. Pick the logins your Bots need.', { n: found.room })}</Banner>}
          {found.logins.length > SEARCH_FROM && <input className="input" type="search" aria-label={t('Search logins')} placeholder={t('Search logins')} value={q} onChange={(e) => setQ(e.target.value)} />}
          {rows.length > 1 && <Checkbox checked={ticked === rows.length} indeterminate={ticked > 0 && ticked < rows.length} onChange={(v) => set(rows.map((l) => l.i), v)} label={t('Select all')} />}
          {found.logins.length > 0 && (
            <div className="vault-picks" role="group" aria-label={t('Logins to import')}>
              {rows.slice(0, SHOWN).map((l) => <Checkbox key={l.i} checked={on.has(l.i)} onChange={(v) => set([l.i], v)} label={<>{l.sites.join(', ')} <span className="hint">{[l.username, l.name, l.clash ? t('more than one password') : '', l.coded ? t('password may be wrong') : '', l.common ? t('could hide ordinary text') : ''].filter(Boolean).join(' · ')}</span></>} />)}
              {!rows.length && <p className="hint">{t('No login matches that.')}</p>}
              {rows.length > SHOWN && <p className="hint">{t('Showing the first {n}. Search to find the rest.', { n: SHOWN })}</p>}
            </div>
          )}
          {found.logins.some((l) => l.common) && <p className="hint">{t('Tabs hides a saved password wherever it appears. A short one, or one made of plain words, numbers or an address, would hide that text in your chats too, so those are not ticked.')}</p>}
          {found.logins.some((l) => l.coded) && <p className="hint">{t('Some passwords hold a code such as &amp;. LastPass can write the signs &, < and > that way, so the wrong password would be saved. Those are not ticked: compare them with your password manager, and if they differ, type the right one with Add secret.')}</p>}
          {found.logins.some((l) => l.clash) && <p className="hint">{t('Some accounts are in the file with more than one password. Those are not ticked: pick the one that works.')}</p>}
        </>
      )}
    </Modal>
  )
}
