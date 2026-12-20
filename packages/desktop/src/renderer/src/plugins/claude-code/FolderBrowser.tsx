import { PLAIN_NOTE, type CodeBrowseRes } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { nativePicker } from '../../lib/codeMachines'
import { Icon } from '../../components/icons'
import { Button, Dialog } from '../../ui'
import { codeApi } from './api'
import { t } from '../../../../shared/i18n'

/** Folders of one computer, listed by the server (its own disk, or the paired computer's daemon). Directories only, any of them can be chosen (a git folder shows a git badge); a typed path is only a "Go to", the server validates it. */
export function FolderBrowser({ machineId, machineName, start, onPick, onClose }: { machineId: string; machineName?: string; start?: string; onPick(path: string): void; onClose(): void }) {
  const [r, setR] = useState<CodeBrowseRes | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [goto, setGoto] = useState('')
  const go = useCallback(async (p?: string) => {
    try { const n = await codeApi.browse(machineId, p); setR(n); setGoto(n.path); setErr(null) } catch (e) { setErr(errText(e)) }
  }, [machineId])
  useEffect(() => { void go(start) }, [go, start])
  const crumbs = r ? r.path.split('/').filter(Boolean) : []
  const join = (i: number) => `/${crumbs.slice(0, i + 1).join('/')}`
  return (
    <Dialog title={`Choose a folder on ${machineName ?? 'the computer'}`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!r} data-testid="fb-choose" onClick={() => r && onPick(r.path)}>{t('Choose this folder')}</Button></>}>
      <div className="stack gap-2" data-testid="folder-browser">
        <div className="row gap">
          <Button size="sm" variant="ghost" icon="chevronUp" aria-label={t('Up one folder')} tip="Up one folder" disabled={!r?.parent} onClick={() => void go(r?.parent)} />
          <nav className="row gap grow" aria-label={t('Folder path')}><Button size="sm" variant="ghost" onClick={() => void go('/')}>/</Button>{crumbs.map((c, i) => <Button key={join(i)} size="sm" variant="ghost" onClick={() => void go(join(i))}>{c}</Button>)}</nav>
        </div>
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); if (goto.trim()) void go(goto.trim()) }}>
          <input className="grow mono" aria-label={t('Go to a folder')} value={goto} onChange={(e) => setGoto(e.target.value)} />
          <Button size="sm" type="submit">{t('Go to')}</Button>
        </form>
        {err && <p className="error-text" role="alert">{err}</p>}
        <ul className="stack" aria-label={t('Folders')} style={{ maxHeight: 320, overflow: 'auto', listStyle: 'none', padding: 0, margin: 0 }}>
          {r?.dirs.map((d) => (
            <li key={d.name}><Button variant="ghost" className="grow" onClick={() => void go(`${r.path.replace(/\/$/, '')}/${d.name}`)}><Icon name="folder" size={14} /><span className="truncate">{d.name}</span>{d.repo && <span className="hint" title={t('A git repo')} data-testid="fb-git">{t('git')}</span>}</Button></li>
          ))}
          {r && !r.dirs.length && <li className="hint">{t('No folders here.')}</li>}
        </ul>
        {r && <p className="hint">{r.repo ? t('This folder is a git repo.') : PLAIN_NOTE}</p>}
      </div>
    </Dialog>
  )
}

let remote: Promise<boolean> | undefined
/** True when the app talks to a server on another computer (Settings > remote server); then no native dialog can see its disk. */
export const isRemoteServer = (): Promise<boolean> => (remote ??= Promise.resolve(window.desktop.getRemoteServer()).then((r) => !!r, () => false))

let self: Promise<string | undefined> | undefined
/** This app's own computer id (its daemon pairs with it), so the picker can tell "this computer" from the server's. */
export const hereMachineId = (): Promise<string | undefined> => (self ??= Promise.resolve(window.desktop.machineId?.()).then((id) => (typeof id === 'string' && id ? id : undefined), () => undefined))

/** `pick()` resolves with a folder of `machine`: the native dialog when this app owns the server and the machine is it, else a browser dialog over the server. Render `dialog` somewhere. */
export function useFolderPicker(machine: { id: string; label: string; server: boolean } | undefined): { pick(): Promise<string | null>; dialog: ReactNode } {
  const [open, setOpen] = useState(false)
  const done = useRef<((p: string | null) => void) | null>(null)
  const finish = (p: string | null) => { setOpen(false); done.current?.(p); done.current = null }
  const pick = async (): Promise<string | null> => {
    if (!machine) return null
    if (nativePicker(await isRemoteServer(), machine, await hereMachineId())) return window.desktop.pickFolder().catch(() => null)
    return new Promise((res) => { done.current = res; setOpen(true) })
  }
  return { pick, dialog: open && machine ? <FolderBrowser machineId={machine.id} machineName={machine.label} onPick={finish} onClose={() => finish(null)} /> : null }
}
