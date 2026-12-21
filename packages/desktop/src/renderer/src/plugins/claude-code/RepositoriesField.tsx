import type { CodeProjectRepos, CodeRepo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { Banner, Button, Field } from '../../ui'
import { codeApi } from './api'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'
import { repoMachine } from '../../lib/codeMachines'
import { t } from '../../../../shared/i18n'

/** Settings > Projects > Repositories (T3 multi-repository projects): what the project covers, and the folders the owner tracks for it on this computer. Removing a folder never deletes files. */
export function RepositoriesField({ r }: { r: CodeRepo }) {
  const { machines } = useCodeMachines()
  const machine = machines.find((m) => m.id === repoMachine(r, machines))
  const picker = useFolderPicker(machine)
  const [v, setV] = useState<CodeProjectRepos | null>(null)
  const [err, setErr] = useState('')
  const [file, setFile] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { codeApi.repositories(r.id).then(setV).catch(() => setV(null)) }, [r.id])
  useEffect(load, [load])
  if (!r.path.trim() || (machine && !machine.server)) return null // task folders are made on the server's own disk
  const run = async (f: () => Promise<CodeProjectRepos>) => { setBusy(true); setErr(''); try { setV(await f()) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  // A folder that holds a .code-workspace file adds the folders it lists; any other folder is tracked itself (its repositories are found inside it).
  const add = (p: string) => run(async () => {
    const { candidates } = await codeApi.scanFolders(r.id, p)
    const listed = candidates.filter((c) => c.source === 'code-workspace')
    return codeApi.trackFolders(r.id, listed.length ? listed.map((c) => c.path) : [p])
  })
  return <Field label={t('Repositories')}>
    {() => <div className="stack gap-2" data-testid="repos-field">
      {v && v.repos.length === 0 && <span className="hint">{t('This project covers one repository. Add a folder to cover more: a worktree task can then hold several.')}</span>}
      {v?.repos.map((x) => <div key={x.path} className="row gap-2" data-testid="repo-row"><code>{x.name}</code><span className="hint truncate">{x.primary ? t('the project folder') : x.inside ? t('inside the project') : x.path}{x.empty ? t(' · no commits yet, left out of worktrees') : ''}{x.ignored ? t(' · ignored') : ''}</span></div>)}
      {v && v.folders.length > 0 && <div className="stack gap-1" aria-label={t('Tracked folders')}>
        {v.folders.map((f) => <div key={f} className="row gap-2"><code className="truncate grow">{f}</code><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => codeApi.untrackFolder(r.id, f))}>{t('Remove')}</Button></div>)}
      </div>}
      <div className="row gap-2">
        <Button size="sm" disabled={busy} onClick={() => void picker.pick().then((p) => { if (p) void add(p) })}>{t('Add folder')}</Button>
      </div>
      <form className="row gap-2" onSubmit={(e) => { e.preventDefault(); if (file.trim()) void add(file.trim()).then(() => setFile('')) }}>
        <input className="grow mono" aria-label={t('Path of a .code-workspace file')} placeholder={t('/path/to/project.code-workspace')} value={file} onChange={(e) => setFile(e.target.value)} />
        <Button size="sm" type="submit" disabled={busy || !file.trim()}>{t('Import workspace file')}</Button>
      </form>
      <span className="hint">{t('Repositories are found inside the project folder (one level down, plus one inside folders such as src or packages). Add folders for repositories elsewhere, or import the folders a .code-workspace file lists; up to 128 per computer. To leave one out, list its relative path under ignoreRepositories in .tabs/project.json.')}</span>
      {err && <Banner kind="error">{err}</Banner>}
      {picker.dialog}
    </div>}
  </Field>
}
