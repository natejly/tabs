import { showError, showToast } from './toast'
import { t } from '../../../shared/i18n'

const ASK_MS = 400

/**
 * Whether a menu may offer Copy file for this path: the desktop app, a file (not a folder) it is allowed to hand out, on this computer. `local` says where the path lives when the caller knows;
 * without it, it is the server's (a window that may not ask where that is gets no row). Asked before the menu opens, so a disk that does not answer costs the row and not the menu.
 */
export async function canCopyFile(file: string, local?: boolean): Promise<boolean> {
  if (typeof window.desktop?.canCopyFile !== 'function') return false
  const ask = async (): Promise<boolean> => (local ?? !(await window.desktop.getRemoteServer())) && (await window.desktop.canCopyFile(file)) === true
  return Promise.race([ask().catch(() => false), new Promise<boolean>((r) => setTimeout(() => r(false), ASK_MS))])
}

/** Puts the file itself on the clipboard and says so: nothing on screen shows that it worked. */
export async function copyFile(file: string): Promise<void> {
  if (await window.desktop.copyFile(file).catch(() => false)) showToast(t('File copied'))
  else showError(t('This file could not be copied. It may have been moved or deleted.'))
}
