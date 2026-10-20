import { Menu, Tray, nativeImage } from 'electron'
import { stopAll, resume } from './control'
import { statusLabel } from './logic'
import { onStateChange, state } from './state'

/** 18px ring, drawn as a raw BGRA bitmap and marked as a macOS template image. */
function icon() {
  const n = 18
  const buf = Buffer.alloc(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - 8.5, y - 8.5)
      if (d <= 7 && d >= 4.5) buf.writeUInt32LE(0xff000000, (y * n + x) * 4) // opaque black
    }
  const img = nativeImage.createFromBitmap(buf, { width: n, height: n })
  img.setTemplateImage(true)
  return img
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
    tray?.setTitle(state.approvals.size > 0 && !state.halted ? String(state.approvals.size) : '')
  }
  onStateChange(refresh)
  refresh()
}
