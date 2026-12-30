import { app, ipcMain, shell } from 'electron'
import { codingDesktop } from '../renderer/src/plugins/coding'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import type { IpcHandle } from './ipc'
import { nativeLink } from './nativeLink'

const CHANNELS = ['coding:openNative']

/** Coding's main-process hook. Disable removes handlers and leaves server sessions running. */
export function codingMainPlugin(d: { handle: IpcHandle }): DesktopPlugin {
  return {
    ...codingDesktop,
    ipc: () => {
      d.handle('coding:openNative', async (engine, id) => {
        const url = nativeLink(engine, id)
        if (!url) return 'failed'
        if (!app.getApplicationNameForProtocol(url)) return 'no-app'
        try { await shell.openExternal(url); return 'opened' } catch { return 'failed' }
      })
      return () => { for (const c of CHANNELS) ipcMain.removeHandler(c) }
    },
  }
}
