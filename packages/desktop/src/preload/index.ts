import { contextBridge, ipcRenderer } from 'electron'
import { parsePopItem } from '../renderer/src/lib/popout'
import type { AppleSttEvent, CommandPrefs, DesktopApi, DictationPrefs, NotchCommand, NotchPrefs, NotchState, OverlaySettings } from '@boathouse/protocol'

const VIBRANCY_ARG = '--boathouse-vibrancy' // set by main/window.ts for the vibrant main window only

const sub = <T>(ch: string, fn: (v: T) => void) => {
  const l = (_e: unknown, v: T) => fn(v)
  ipcRenderer.on(ch, l)
  return () => { ipcRenderer.removeListener(ch, l) }
}

const api: DesktopApi = {
  environment: { platform: process.platform, isDesktop: true, vibrancy: process.argv.includes(VIBRANCY_ARG) },
  getServerConnection: () => ipcRenderer.invoke('desktop:getServerConnection'),
  getLocalToolPermission: () => ipcRenderer.invoke('desktop:getLocalToolPermission'),
  setLocalToolPermission: (p) => ipcRenderer.invoke('desktop:setLocalToolPermission', p),
  setTheme: (t) => ipcRenderer.invoke('desktop:setTheme', t),
  getDevMode: () => ipcRenderer.invoke('desktop:getDevMode'),
  setDevMode: (v) => ipcRenderer.invoke('desktop:setDevMode', v),
  setVisibleChat: (id) => ipcRenderer.invoke('desktop:setVisibleChat', id),
  getRemoteServer: () => ipcRenderer.invoke('desktop:getRemoteServer'),
  setRemoteServer: (s) => ipcRenderer.invoke('desktop:setRemoteServer', s),
  testRemoteServer: (s) => ipcRenderer.invoke('desktop:testRemoteServer', s),
  tailscaleStatus: () => ipcRenderer.invoke('desktop:tailscaleStatus'),
  tailscaleServe: () => ipcRenderer.invoke('desktop:tailscaleServe'),
  tailscaleUnserve: () => ipcRenderer.invoke('desktop:tailscaleUnserve'),
  tailscaleIp: () => ipcRenderer.invoke('desktop:tailscaleIp'),
  tailscaleReachable: (ip) => ipcRenderer.invoke('desktop:tailscaleReachable', ip),
  pairWithHome: (s) => ipcRenderer.invoke('desktop:pairWithHome', s),
  machineId: () => ipcRenderer.invoke('desktop:machineId'),
  openExternal: (url) => ipcRenderer.invoke('desktop:openExternal', url),
  openInChrome: (url, botId, paired) => ipcRenderer.invoke('desktop:openInChrome', url, botId, paired),
  web: {
    onOpen: (cb) => sub('web:open', cb),
    onDownload: (cb) => sub('web:download', cb),
    onKey: (cb) => sub('web:key', cb),
    onFavicon: (cb) => sub('web:favicon', cb),
    favicon: (url, probe) => ipcRenderer.invoke('desktop:webFavicon', url, probe),
    share: (agentId, url) => ipcRenderer.invoke('desktop:webShare', agentId, url),
    take: (agentId, url) => ipcRenderer.invoke('desktop:webTake', agentId, url),
    pageText: (guestId) => ipcRenderer.invoke('desktop:webPageText', guestId),
  },
  botweb: {
    onOpen: (cb) => sub('botweb:open', cb),
    onClose: (cb) => sub('botweb:close', cb),
    onReveal: (cb) => sub('botweb:reveal', cb),
    onAct: (cb) => sub('botweb:act', cb),
    ready: (key, guestId) => ipcRenderer.invoke('desktop:botwebReady', key, guestId),
    closed: (key) => ipcRenderer.invoke('desktop:botwebClosed', key),
  },
  chromeOwner: {
    profiles: () => ipcRenderer.invoke('chromeOwner:profiles'),
    run: (profile, want) => ipcRenderer.invoke('chromeOwner:run', profile, want),
    onProgress: (cb) => sub('chromeOwner:progress', cb),
    status: () => ipcRenderer.invoke('chromeOwner:status'),
    removeAll: () => ipcRenderer.invoke('chromeOwner:removeAll'),
    passwords: { list: () => ipcRenderer.invoke('chromeOwner:pwList'), remove: (id) => ipcRenderer.invoke('chromeOwner:pwRemove', id), removeAll: () => ipcRenderer.invoke('chromeOwner:pwRemoveAll') },
    autofill: { list: (g) => ipcRenderer.invoke('chromeOwner:afList', g), fill: (g, id) => ipcRenderer.invoke('chromeOwner:afFill', g, id) },
    sites: (q) => ipcRenderer.invoke('chromeOwner:sites', q),
    favorites: () => ipcRenderer.invoke('chromeOwner:favorites'),
    home: () => ipcRenderer.invoke('chromeOwner:home'),
    suggest: (t) => ipcRenderer.invoke('chromeOwner:suggest', t),
    clearHistory: () => ipcRenderer.invoke('chromeOwner:clearHistory'),
  },
  openWidgetUrl: (url) => ipcRenderer.invoke('desktop:openWidgetUrl', url),
  saveDelivered: (key, name, data) => ipcRenderer.invoke('desktop:saveDelivered', key, name, data),
  exportDoc: (name, format, payload) => ipcRenderer.invoke('desktop:exportDoc', name, format, payload),
  canvasPage: (js) => ipcRenderer.invoke('desktop:canvasPage', js),
  revealDelivered: (key, name, data) => ipcRenderer.invoke('desktop:revealDelivered', key, name, data),
  revealPath: (file) => ipcRenderer.invoke('desktop:revealPath', file),
  openInEditor: (file) => ipcRenderer.invoke('desktop:openInEditor', file),
  showExtensionFolder: () => ipcRenderer.invoke('desktop:showExtensionFolder'),
  perms: { status: () => ipcRenderer.invoke('perms:status'), ask: (k) => ipcRenderer.invoke('perms:ask', k) },
  openPrivacyPane: (pane) => ipcRenderer.invoke('desktop:openPrivacyPane', pane),
  pickFolder: () => ipcRenderer.invoke('desktop:pickFolder'),
  pickPackage: () => ipcRenderer.invoke('desktop:pickPackage'),
  oauthListen: () => ipcRenderer.invoke('desktop:oauthListen'),
  oauthResult: (url) => ipcRenderer.invoke('desktop:oauthResult', url),
  stopAll: () => ipcRenderer.invoke('desktop:stopAll'),
  resume: () => ipcRenderer.invoke('desktop:resume'),
  touchid: {
    available: () => ipcRenderer.invoke('desktop:touchidAvailable'),
    approve: (id, nonce, reason, actionHash) => ipcRenderer.invoke('desktop:touchidApprove', id, nonce, reason, actionHash),
    reveal: (id, reason) => ipcRenderer.invoke('desktop:touchidReveal', id, reason),
    authorize: (id, reason) => ipcRenderer.invoke('desktop:touchidAuthorize', id, reason),
  },
  meetings: {
    sck: {
      available: () => ipcRenderer.invoke('meetings:sck:available'),
      start: () => ipcRenderer.invoke('meetings:sck:start'),
      stop: () => ipcRenderer.invoke('meetings:sck:stop'),
      onFrame: (cb) => sub('meetings:sck:frame', (f: { sampleRate: number; pcm: ArrayBuffer }) => cb({ sampleRate: f.sampleRate, pcm: f.pcm })),
      onError: (cb) => sub('meetings:sck:error', (m: unknown) => cb(String(m))),
    },
    setRecording: (on) => ipcRenderer.invoke('meetings:setRecording', on),
    overlay: {
      toggle: () => ipcRenderer.invoke('overlay:toggle'),
      show: () => ipcRenderer.invoke('overlay:show'),
      isVisible: () => ipcRenderer.invoke('overlay:isVisible'),
      onVisible: (cb) => sub('meetings:overlay:visible', (on: boolean) => cb(!!on)),
      getSettings: () => ipcRenderer.invoke('overlay:getSettings'),
      setSettings: (patch) => ipcRenderer.invoke('overlay:setSettings', patch),
    },
    overlayWindow: {
      hide: () => ipcRenderer.invoke('overlay:hide'),
      setCompact: (on) => ipcRenderer.invoke('overlay:setCompact', on),
      captureScreen: () => ipcRenderer.invoke('overlay:captureScreen'),
      openScreenSettings: () => ipcRenderer.invoke('overlay:openScreenSettings'),
      openMain: () => ipcRenderer.invoke('overlay:openMain'),
      onCommand: (cb) => sub('meetings:overlay:command', (c: 'say' | 'screen') => cb(c)),
      getSettings: () => ipcRenderer.invoke('overlay:getSettings'),
      onSettings: (cb) => sub('meetings:overlay:settings', (s: OverlaySettings) => cb(s)),
    },
  },
  pluginsRefresh: () => ipcRenderer.invoke('plugins:refresh'),
  dictation: {
    getSettings: () => ipcRenderer.invoke('dictation:getSettings'),
    setSettings: (patch: Partial<DictationPrefs>) => ipcRenderer.invoke('dictation:setSettings', patch),
    openAccessibility: () => ipcRenderer.invoke('dictation:openAccessibility'),
  },
  notch: {
    getSettings: () => ipcRenderer.invoke('notch:getSettings'),
    setSettings: (patch: Partial<NotchPrefs>) => ipcRenderer.invoke('notch:setSettings', patch),
    displays: () => ipcRenderer.invoke('notch:displays'),
    state: (s: NotchState) => ipcRenderer.invoke('notch:state', s),
    reply: (text: string) => ipcRenderer.invoke('notch:reply', text),
    onCommand: (cb: (c: NotchCommand) => void) => sub('notch:cmd', (c: NotchCommand) => { if (c && typeof c === 'object' && typeof c.op === 'string') cb(c) }),
  },
  commands: {
    getSettings: () => ipcRenderer.invoke('commands:getSettings'),
    setSettings: (patch: Partial<CommandPrefs>) => ipcRenderer.invoke('commands:setSettings', patch),
    status: () => ipcRenderer.invoke('commands:status'),
    openAccessibility: () => ipcRenderer.invoke('commands:openAccessibility'),
    callActive: (active: boolean) => ipcRenderer.invoke('commands:callActive', active),
  },
  voice: {
    getSettings: () => ipcRenderer.invoke('voice:getSettings'),
    setSettings: (patch) => ipcRenderer.invoke('voice:setSettings', patch),
    micStatus: () => ipcRenderer.invoke('voice:micStatus'),
    askMic: () => ipcRenderer.invoke('voice:askMic'),
    openMicSettings: () => ipcRenderer.invoke('voice:openMicSettings'),
    say: (text) => ipcRenderer.invoke('voice:say', text),
    sayAudio: (text) => ipcRenderer.invoke('voice:sayAudio', text),
    stopSaying: () => ipcRenderer.invoke('voice:stopSaying'),
    listVoices: () => ipcRenderer.invoke('voice:listVoices'),
    appleSttOpen: () => ipcRenderer.invoke('voice:appleSttOpen'),
    appleSttSend: (kind, payload) => ipcRenderer.send('voice:appleSttSend', kind, payload),
    appleSttClose: () => ipcRenderer.invoke('voice:appleSttClose'),
    onAppleStt: (cb) => sub('voice:appleStt', (e: AppleSttEvent) => { if (e && typeof e === 'object' && typeof e.t === 'string') cb(e) }),
    onPtt: (cb) => sub('voice:ptt', (p: unknown) => cb(p === 'up' ? 'up' : p === 'cancel' ? 'cancel' : 'down')),
    pttMode: () => ipcRenderer.invoke('voice:pttMode'),
    openInputSettings: () => ipcRenderer.invoke('voice:openInputSettings'),
    onWake: (cb) => sub('voice:wake', () => cb()),
    onWakeState: (cb) => sub('voice:wake-state', (s: { armed: boolean; reason?: string }) => cb(s)),
    quickEntry: {
      hide: () => ipcRenderer.invoke('quick:hide'),
      resize: (h) => ipcRenderer.invoke('quick:resize', h),
      openMain: (agentId) => ipcRenderer.invoke('quick:openMain', agentId),
    },
  },
  popOut: (item) => ipcRenderer.invoke('desktop:popOut', item),
  dock: (item) => ipcRenderer.invoke('desktop:dock', item),
  onDock: (cb) => sub('desktop:dock', (raw: unknown) => { const item = parsePopItem(raw); if (item) cb(item) }),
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
