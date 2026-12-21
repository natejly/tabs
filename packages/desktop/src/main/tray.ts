import { app, Menu, Tray, nativeImage } from 'electron'
import { join } from 'node:path'
import { stopAll, resume } from './control'
import { badgeLabel, dockMenuTemplate, statusLabel } from './logic'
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

/** App commands the Dock menu and the status item share; index.ts wires them to the window. */
export interface TrayActions { showWindow: () => void; quit: () => void; newChat: () => void; settings: () => void }

/**
 * The Dock menu (always) and the menu-bar status item (opt in: Settings > General, default off). The Dock badge counts approvals; the status item shows no duplicate counter.
 */
export function createTray(a: TrayActions): void {
  const refresh = () => {
    const now = Date.now(), cur = oldestStart(state.runs.values())
    if (cur === null && runStart !== null) doneUntil = doneAfter(runStart, now, doneUntil)
    runStart = cur
    const ts = trayState({ halted: state.halted, approvals: state.approvals.size, working: state.runs.size, doneUntil, now })
    clearTimeout(expiry)
    if (ts === 'done') expiry = setTimeout(refresh, doneUntil - now + 50)
    if (state.menuBarItem || process.platform !== 'darwin') { // the opt-in is a Mac setting; elsewhere the tray is how a hidden window comes back
      if (!tray) { tray = new Tray(icon(ts)); tray.setToolTip('Tabs') }
      tray.setImage(icon(ts))
      const label = statusLabel({ halted: state.halted, pending: state.approvals.size, stopFailed: state.stopFailed })
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label, enabled: false },
          { label: t('Stop all agents'), click: () => void stopAll().catch(() => {}) },
          { label: t('Resume'), click: () => void resume().catch(() => {}) },
          { label: t('Open Tabs'), click: a.showWindow },
          { type: 'separator' },
          { label: t('Quit Tabs'), click: a.quit },
        ]),
      )
    } else if (tray) { tray.destroy(); tray = null }
    app.dock?.setBadge(badgeLabel(state.approvals.size, state.halted, state.unreadCode))
    // Dock menu (Messages: New Message): rebuilt beside the badge so Stop/Resume follows the halt state.
    const click: Record<string, () => void> = { 'new-chat': a.newChat, 'stop-all': () => void stopAll().catch(() => {}), resume: () => void resume().catch(() => {}), settings: a.settings }
    app.dock?.setMenu(Menu.buildFromTemplate(dockMenuTemplate({ halted: state.halted }, { newChat: t('New Chat'), stopAll: t('Stop all agents'), resume: t('Resume'), settings: t('Settings…') }).map((i) => ('type' in i ? { type: 'separator' as const } : { label: i.label, click: click[i.id]! }))))
  }
  onStateChange(refresh)
  refresh()
}
