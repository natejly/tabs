import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '@grokbot/protocol'

const api: DesktopApi = {
  environment: { platform: process.platform, isDesktop: true },
  getServerConnection: () => ipcRenderer.invoke('desktop:getServerConnection'),
  getLocalToolPermission: () => ipcRenderer.invoke('desktop:getLocalToolPermission'),
  setLocalToolPermission: (p) => ipcRenderer.invoke('desktop:setLocalToolPermission', p),
  getShowAvatars: () => ipcRenderer.invoke('desktop:getShowAvatars'),
  setShowAvatars: (v) => ipcRenderer.invoke('desktop:setShowAvatars', v),
  getAdvancedMode: () => ipcRenderer.invoke('desktop:getAdvancedMode'),
  setAdvancedMode: (v) => ipcRenderer.invoke('desktop:setAdvancedMode', v),
  getRemoteServer: () => ipcRenderer.invoke('desktop:getRemoteServer'),
  setRemoteServer: (s) => ipcRenderer.invoke('desktop:setRemoteServer', s),
  testRemoteServer: (s) => ipcRenderer.invoke('desktop:testRemoteServer', s),
  openExternal: (url) => ipcRenderer.invoke('desktop:openExternal', url),
  pickFolder: () => ipcRenderer.invoke('desktop:pickFolder'),
  oauthListen: () => ipcRenderer.invoke('desktop:oauthListen'),
  oauthResult: (url) => ipcRenderer.invoke('desktop:oauthResult', url),
  stopAll: () => ipcRenderer.invoke('desktop:stopAll'),
  resume: () => ipcRenderer.invoke('desktop:resume'),
  onNavigate: (cb) => {
    ipcRenderer.on('desktop:navigate', (_e, view) => { if (typeof view === 'string') cb(view) })
  },
}
contextBridge.exposeInMainWorld('desktop', api)
