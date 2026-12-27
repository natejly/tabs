import { createContext, useEffect, useState } from 'react'
import { Button, Dialog } from '../ui'
import { openIn } from '../lib/editorPref'
import { t } from '../../../shared/i18n'

/** What a file link in a reply can do for the session it sits in: its folder, and how to show a path in the session's own views. Absent (plain chat) = editor and Finder only. */
export interface FileLinkEnv {
  /** The session's folder (absolute). */
  cwd: string
  /** Show a path (relative to `cwd`) at a line. `panel`: in the side panel, whatever a plain click does. `from`: the link, which gets the focus back when what opened closes. */
  openFile(rel: string, line?: number, o?: { panel?: boolean; from?: HTMLElement | null }): void
  /** Open a path as its own tab (a viewer that previews pictures, PDFs and pages). */
  openTab(rel: string): void
  /** Show a path in the Diff view; absent when the session has none. */
  openDiff?(rel: string): void
  /** False when the session's folder is on another computer: its files cannot be dragged out as files from here. Absent = on this computer. */
  local?: boolean
}
export const FileLinkCtx = createContext<FileLinkEnv | undefined>(undefined)

export const MEDIA = /\.(png|jpe?g|gif|webp|svg|bmp|avif|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|pdf|html?)$/i

/** A file outside the session's folder: its text, read-only. Pictures, binaries and files outside the home folder say so and offer the editor. */
export function OutsideFile({ path, line, onClose }: { path: string; line?: number; onClose: () => void }) {
  const [r, setR] = useState<{ text: string; truncated: boolean } | false | undefined>()
  useEffect(() => { let dead = false; void window.desktop.readTextFile(path).then((x) => { if (!dead) setR(x) }).catch(() => { if (!dead) setR(false) }); return () => { dead = true } }, [path])
  return (
    <Dialog title={path.split('/').pop() ?? path} size="lg" onClose={onClose} footer={<>
      <Button onClick={() => void openIn(path, line ? { line } : undefined)}>{t('Open in editor')}</Button>
      <Button onClick={onClose}>{t('Close')}</Button>
    </>}>
      <p className="hint truncate" title={path}>{t('{path} (read-only, outside this session\'s folder)', { path })}</p>
      {r === undefined ? <span className="hint">{t('Loading…')}</span>
        : r === false ? <p className="hint">{t('This is not a text file Tabs can show here.')}</p>
        : <><pre className="outside-file" tabIndex={0}>{r.text}</pre>{r.truncated && <p className="hint">{t('Showing the first 1 MB.')}</p>}</>}
    </Dialog>
  )
}
