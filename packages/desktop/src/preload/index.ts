import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '@grokbot/protocol'

const api: DesktopApi = {
  environment: { platform: process.platform, isDesktop: true },
  getServerConnection: () => ipcRenderer.invoke('desktop:getServerConnection'),
  getLocalToolPermission: () => ipcRenderer.invoke('desktop:getLocalToolPermission'),
  setLocalToolPermission: (p) => ipcRenderer.invoke('desktop:setLocalToolPermission', p),
  setTheme: (t) => ipcRenderer.invoke('desktop:setTheme', t),
  getAdvancedMode: () => ipcRenderer.invoke('desktop:getAdvancedMode'),
  setAdvancedMode: (v) => ipcRenderer.invoke('desktop:setAdvancedMode', v),
  getRemoteServer: () => ipcRenderer.invoke('desktop:getRemoteServer'),
  setRemoteServer: (s) => ipcRenderer.invoke('desktop:setRemoteServer', s),
  testRemoteServer: (s) => ipcRenderer.invoke('desktop:testRemoteServer', s),
  openExternal: (url) => ipcRenderer.invoke('desktop:openExternal', url),
  openWidgetUrl: (url) => ipcRenderer.invoke('desktop:openWidgetUrl', url),
  pickFolder: () => ipcRenderer.invoke('desktop:pickFolder'),
  pickPackage: () => ipcRenderer.invoke('desktop:pickPackage'),
  oauthListen: () => ipcRenderer.invoke('desktop:oauthListen'),
  oauthResult: (url) => ipcRenderer.invoke('desktop:oauthResult', url),
  stopAll: () => ipcRenderer.invoke('desktop:stopAll'),
  resume: () => ipcRenderer.invoke('desktop:resume'),
  touchid: {
    available: () => ipcRenderer.invoke('desktop:touchidAvailable'),
    approve: (id, nonce, reason) => ipcRenderer.invoke('desktop:touchidApprove', id, nonce, reason),
    reveal: (id, reason) => ipcRenderer.invoke('desktop:touchidReveal', id, reason),
  },
  voice: {
    getSettings: () => ipcRenderer.invoke('voice:getSettings'),
    setSettings: (patch) => ipcRenderer.invoke('voice:setSettings', patch),
    micStatus: () => ipcRenderer.invoke('voice:micStatus'),
    askMic: () => ipcRenderer.invoke('voice:askMic'),
    openMicSettings: () => ipcRenderer.invoke('voice:openMicSettings'),
    say: (text) => ipcRenderer.invoke('voice:say', text),
    stopSaying: () => ipcRenderer.invoke('voice:stopSaying'),
    listVoices: () => ipcRenderer.invoke('voice:listVoices'),
    quickEntry: {
      hide: () => ipcRenderer.invoke('quick:hide'),
      openMain: (agentId) => ipcRenderer.invoke('quick:openMain', agentId),
    },
  },
  onNavigate: (cb) => {
    ipcRenderer.on('desktop:navigate', (_e, view) => { if (typeof view === 'string') cb(view) })
  },
  onWindowHidden: (cb) => {
    const h = () => cb()
    ipcRenderer.on('desktop:windowHidden', h)
    return () => { ipcRenderer.off('desktop:windowHidden', h) }
  },
}
contextBridge.exposeInMainWorld('desktop', api)
