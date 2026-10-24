import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { gateAfter, voiceOverlayVisible, type OverlayGate } from './voiceOverlayLogic'
import { secureWindow, webPreferences } from './window'

const W = 380
const H = 460

/** Floating voice panel. The main window owns the mic; this window only shows the call and its buttons. */
export function createVoiceOverlay(deps: { getMain: () => BrowserWindow | null; showMain: () => void }) {
  let win: BrowserWindow | null = null
  let gate: OverlayGate = { active: false, closed: false }
  let agentId = ''
  let pending: unknown = null

  const main = () => deps.getMain()
  const tellMain = (ch: string, v: unknown) => { const w = main(); if (w && !w.isDestroyed()) w.webContents.send(ch, v) }

  function ensure(): BrowserWindow {
    if (win && !win.isDestroyed()) return win
    const transparent = process.platform === 'darwin'
    const w = new BrowserWindow({
      width: W, height: H, show: false, frame: false, transparent, ...(transparent && { backgroundColor: '#00000000' }),
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      icon: join(__dirname, '../../build/icon.png'),
      webPreferences: webPreferences(),
    })
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    secureWindow(w, '#/voice')
    w.on('close', (e) => {
      if (quitting || w.isDestroyed()) return
      e.preventDefault()
      close()
    })
    w.on('closed', () => { if (win === w) win = null })
    win = w
    return w
  }

  function place(w: BrowserWindow) {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    w.setPosition(Math.round(workArea.x + workArea.width - W - 24), Math.round(workArea.y + 24))
  }

  function paint() {
    const w = ensure()
    const send = () => { if (!w.isDestroyed() && pending) w.webContents.send('voice-overlay:state', pending) }
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send)
    else send()
    if (voiceOverlayVisible(gate)) {
      if (!w.isVisible()) place(w)
      w.showInactive()
    } else if (w.isVisible()) w.hide()
  }

  let latch = false // close hides until the session actually reports inactive, so a late sync cannot reopen it
  let quitting = false
  function close() {
    latch = true
    gate = gateAfter(gate, 'close')
    paint()
    tellMain('voice-overlay:cmd', 'end')
  }

  return {
    window: () => (win && !win.isDestroyed() ? win : null),
    isVisible: () => voiceOverlayVisible(gate) && !!win && !win.isDestroyed() && win.isVisible(),
    /** The renderer reports the session. A rising edge shows the panel; a falling edge hides it. */
    sync(state: { active?: boolean; agentId?: string | null }) {
      const active = !!state?.active
      if (typeof state?.agentId === 'string') agentId = state.agentId
      if (!active) { latch = false; gate = gateAfter(gate, 'end') }
      else if (!latch && !gate.active) gate = gateAfter(gate, 'start')
      pending = state
      paint()
    },
    /** Lets the window close on quit. The close handler otherwise only hides it. */
    release() {
      quitting = true
      if (win && !win.isDestroyed()) win.destroy()
      win = null
    },
    command(cmd: string) {
      if (cmd === 'settings') { deps.showMain(); tellMain('desktop:navigate', 'settings:general'); return }
      if (cmd === 'chat') { deps.showMain(); tellMain('desktop:navigate', agentId ? `chat:${agentId}` : 'chat'); return }
      if (cmd === 'end') { close(); return }
      if (cmd === 'mute') tellMain('voice-overlay:cmd', 'mute')
    },
  }
}
export type VoiceOverlay = ReturnType<typeof createVoiceOverlay>
