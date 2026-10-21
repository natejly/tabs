import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { resume, stopAll } from './control'
import { SERVER_URL } from './paths'
import { getLocalToolPermission, getShowAvatars, isPermission, setLocalToolPermission, setShowAvatars } from './local-settings'
import { readToken } from './server'
import { openExternalSafe } from './window'

/** `ready` resolves when the server is up (rejects if it could not be started). */
export function registerIpc(getWindow: () => BrowserWindow | null, ready: Promise<void>): void {
  const handle = (channel: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const win = getWindow()
      if (!win || event.sender !== win.webContents) throw new Error('Untrusted sender')
      return fn(...args)
    })

  handle('desktop:getServerConnection', async () => {
    await ready
    return { url: SERVER_URL, token: readToken() }
  })
  handle('desktop:getLocalToolPermission', () => getLocalToolPermission())
  handle('desktop:setLocalToolPermission', (p) => {
    if (!isPermission(p)) throw new Error('Invalid permission')
    setLocalToolPermission(p)
  })
  handle('desktop:getShowAvatars', () => getShowAvatars())
  handle('desktop:setShowAvatars', (v) => {
    if (typeof v !== 'boolean') throw new Error('Invalid value')
    setShowAvatars(v)
  })
  handle('desktop:stopAll', () => stopAll())
  handle('desktop:resume', () => resume())
  handle('desktop:openExternal', (url) => {
    if (typeof url !== 'string' || !openExternalSafe(url)) throw new Error('Unsupported URL')
  })
}
