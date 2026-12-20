import { app, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { stopAll, resume } from './control'
import { badgeLabel, statusLabel } from './logic'
import { onStateChange, state } from './state'
import { t } from '../shared/i18n'
import { doneAfter, oldestStart, trayImageName, trayState, type TrayState } from './trayState'

/** Boathouse character per state, black-on-transparent; the "Template" name (+ @2x sibling) makes macOS tint it for the menu bar. */
function icon(s: TrayState) {
  return nativeImage.createFromPath(join(__dirname, '../../build', trayImageName(s)))
}

let tray: Tray | null = null
let runStart: number | null = null
let doneUntil = 0
let expiry: ReturnType<typeof setTimeout> | undefined

export function createTray(showWindow: () => void, quit: () => void): void {
  tray = new Tray(icon('idle'))
  tray.setToolTip('Tabs')
  const refresh = () => {
    const now = Date.now(), cur = oldestStart(state.runs.values())
    if (cur === null && runStart !== null) doneUntil = doneAfter(runStart, now, doneUntil)
    runStart = cur
    const ts = trayState({ halted: state.halted, approvals: state.approvals.size, working: state.runs.size, doneUntil, now })
    tray?.setImage(icon(ts))
    clearTimeout(expiry)
    if (ts === 'done') expiry = setTimeout(refresh, doneUntil - now + 50)
    const label = statusLabel({ halted: state.halted, pending: state.approvals.size, stopFailed: state.stopFailed })
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label, enabled: false },
        { label: t('Stop all agents'), click: () => void stopAll().catch(() => {}) },
        { label: t('Resume'), click: () => void resume().catch(() => {}) },
        { label: t('Open Tabs'), click: showWindow },
        { type: 'separator' },
        { label: t('Quit'), click: quit },
      ]),
    )
    app.dock?.setBadge(badgeLabel(state.approvals.size, state.halted, state.unreadCode))
    tray?.setTitle(state.approvals.size > 0 && !state.halted ? String(state.approvals.size) : '')
  }
  onStateChange(refresh)
  refresh()
}
