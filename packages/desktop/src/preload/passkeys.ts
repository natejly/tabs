// Session preload for the owner's Browser tabs and their popups (never a Bot's, never the Private profile: main/web.ts registers it): a page's passkey calls go to Tabs (shared/passkeyPage.ts, main/passkeys.ts).
// Main takes the site from the frame that asked, so nothing said here is trusted.
import { contextBridge, ipcRenderer } from 'electron'
import { passkeyPage, type PasskeyBridge } from '../shared/passkeyPage'

if (window.isSecureContext && /^https?:$/.test(location.protocol)) {
  const bridge: PasskeyBridge = {
    create: (id, r) => ipcRenderer.invoke('passkey:create', id, r),
    get: (id, r) => ipcRenderer.invoke('passkey:get', id, r),
    cancel: (id) => ipcRenderer.send('passkey:cancel', id),
  }
  contextBridge.executeInMainWorld({ func: passkeyPage, args: [bridge] })
}
