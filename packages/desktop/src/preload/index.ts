import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '@grokbot/protocol'

const api: DesktopApi = {
  environment: { platform: process.platform, isDesktop: true },
  getServerConnection: () => ipcRenderer.invoke('desktop:getServerConnection'),
  getLocalToolPermission: () => ipcRenderer.invoke('desktop:getLocalToolPermission'),
  setLocalToolPermission: (p) => ipcRenderer.invoke('desktop:setLocalToolPermission', p),
  openExternal: (url) => ipcRenderer.invoke('desktop:openExternal', url),
}
contextBridge.exposeInMainWorld('desktop', api)
