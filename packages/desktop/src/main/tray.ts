import { app, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { stopAll, resume } from './control'
import { badgeLabel, statusLabel } from './logic'
import { onStateChange, state } from './state'

/** Boathouse mark, black-on-transparent; the "Template" name (+ @2x sibling) makes macOS tint it for the menu bar. */
function icon() {
  return nativeImage.createFromPath(join(__dirname, '../../build/trayTemplate.png'))
}

let tray: Tray | null = null

export function createTray(showWindow: () => void, quit: () => void): void {
  tray = new Tray(icon())
  tray.setToolTip('Boathouse')
  const refresh = () => {
    const label = statusLabel({ halted: state.halted, pending: state.approvals.size })
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label, enabled: false },
        { label: 'Stop all agents', click: () => void stopAll() },
        { label: 'Resume', click: () => void resume() },
        { label: 'Open Boathouse', click: showWindow },
        { type: 'separator' },
        { label: 'Quit', click: quit },
      ]),
    )
    app.dock?.setBadge(badgeLabel(state.approvals.size, state.halted))
    tray?.setTitle(state.approvals.size > 0 && !state.halted ? String(state.approvals.size) : '')
  }
  onStateChange(refresh)
  refresh()
}
