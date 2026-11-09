import { ipcMain } from 'electron'
import { codingDesktop } from '../renderer/src/plugins/coding'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'

/** Channels this plugin registers. Empty: the terminal lives on the server, not in this process. */
const CHANNELS: string[] = []

/** Coding's main-process hook. Disable removes handlers and leaves server sessions running. */
export function codingMainPlugin(): DesktopPlugin {
  return {
    ...codingDesktop,
    ipc: () => () => { for (const c of CHANNELS) ipcMain.removeHandler(c) },
  }
}
