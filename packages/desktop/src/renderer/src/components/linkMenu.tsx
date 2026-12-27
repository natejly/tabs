import { useState, type MouseEvent, type ReactNode } from 'react'
import { canCopyFile, copyFile } from '../lib/copyFile'
import { openIn } from '../lib/editorPref'
import { ContextMenu, type MenuItem } from '../ui'
import { MEDIA, type FileLinkEnv } from './fileLinkEnv'
import { t } from '../../../shared/i18n'

/** The right-click menu of a link in a reply: the same one in Bot chat (Markdown.tsx) and in a coding session (PlainMarkdown.tsx). */

/** The path a file link names. `rel`: under the session's folder ('' = the folder itself), or null outside it and where there is no session. */
export interface LinkedPath { path: string; rel: string | null; line?: number; column?: number }

const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {})

/** `open`: what a click does, where that is not the editor. `copyable`: the path is a file this computer may put on the clipboard. */
export function fileLinkItems(f: LinkedPath, env: FileLinkEnv | undefined, o: { open?(): void; inPanel?(): void; copyable?: boolean }): MenuItem[] {
  const here = env?.local !== false // a path on another computer: this one's editor and Finder would act on a different file
  const pos = f.line ? { line: f.line, column: f.column } : undefined
  const rel = f.rel
  return [
    ...(o.open ? [{ label: rel === '' ? t('Open') : rel !== null ? t('Open file') : t('Open read-only'), icon: 'file' as const, onSelect: o.open }] : []),
    ...(o.inPanel ? [{ label: t('Open in panel'), icon: 'panel' as const, onSelect: o.inPanel }] : []),
    ...(here && typeof window.desktop?.openInEditor === 'function' ? [{ label: t('Open in editor'), icon: 'code' as const, onSelect: () => void openIn(f.path, pos) }] : []),
    ...(rel && env?.openDiff ? [{ label: t('Open diff'), icon: 'file' as const, onSelect: () => env.openDiff!(rel) }] : []),
    ...(rel && env ? [{ label: MEDIA.test(f.path) ? t('Preview') : t('Open in tab'), icon: 'file' as const, onSelect: () => env.openTab(rel) }] : []),
    ...(here && typeof window.desktop?.revealPath === 'function' ? [{ label: t('Reveal in Finder'), icon: 'folder' as const, onSelect: () => void window.desktop.revealPath(f.path).catch(() => {}) }] : []),
    ...(here && typeof window.desktop?.downloadFile === 'function' ? [{ label: t('Download'), icon: 'download' as const, onSelect: () => void window.desktop.downloadFile(f.path).catch(() => {}) }] : []),
    ...(o.copyable ? [{ label: t('Copy file'), icon: 'copy' as const, onSelect: () => void copyFile(f.path) }] : []),
    ...(rel ? [{ label: t('Copy relative path'), icon: 'copy' as const, onSelect: () => copy(rel) }] : []),
    { label: t('Copy path'), icon: 'copy', onSelect: () => copy(f.path) },
  ]
}

export const webLinkItems = (href: string, open: (beside: boolean) => void): MenuItem[] => [
  { label: t('Open'), onSelect: () => open(false) },
  { label: t('Open beside'), onSelect: () => open(true) },
  { label: t('Open in system browser'), onSelect: () => void window.desktop.openExternal(href).catch(() => {}) },
  { label: t('Copy link'), icon: 'copy', onSelect: () => copy(href) },
]

/**
 * Spread `onContextMenu` on the link and draw `menu` beside it. `file`: the path it names; whether it can be copied is asked before the menu opens, because a real OS menu cannot gain a row once it is up.
 * `items` null: nothing to offer, so the link keeps the window's own menu.
 */
export function useLinkMenu(items: ((copyable: boolean) => MenuItem[]) | null, file?: { path: string; local?: boolean }): { onContextMenu?: (e: MouseEvent) => void; menu: ReactNode } {
  const [at, setAt] = useState<{ x: number; y: number; copyable: boolean } | null>(null)
  if (!items) return { menu: null }
  return {
    onContextMenu: (e) => {
      e.preventDefault()
      const x = e.clientX, y = e.clientY
      if (!file) return setAt({ x, y, copyable: false })
      void canCopyFile(file.path, file.local).then((copyable) => setAt({ x, y, copyable }))
    },
    menu: at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={items(at.copyable)} />,
  }
}
