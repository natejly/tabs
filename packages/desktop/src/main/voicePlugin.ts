import { execFile } from 'node:child_process'
import { app, globalShortcut, ipcMain, shell, systemPreferences, type BrowserWindow } from 'electron'
import type { IpcHandle } from './ipc'
import { getVoice, setVoice } from './local-settings'
import { voiceDesktop, type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { createSpeaker, type ExecFileFn } from './voice'
import { startVoiceInput } from './voiceInput'
import { createVoiceOverlay, type VoiceOverlay } from './voiceOverlay'

const MIC_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const INPUT_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'
const CHANNELS = ['voice:getSettings', 'voice:setSettings', 'voice:pttMode', 'voice:openInputSettings', 'voice:micStatus', 'voice:askMic', 'voice:openMicSettings', 'voice:say', 'voice:stopSaying', 'voice:listVoices', 'voice-overlay:sync', 'voice-overlay:cmd']

/** Voice's main-process hooks. Enable registers them; disable runs each returned unregister. */
export function voiceMainPlugin(d: {
  handle: IpcHandle
  getWindow: () => BrowserWindow | null
  showMain: () => void
  quick: { setShortcut(accel: string): { ok: boolean; error?: string } }
  slot: { overlay: VoiceOverlay | null }
}): DesktopPlugin {
  let input: ReturnType<typeof startVoiceInput> | null = null
  return {
    ...voiceDesktop,
    windows: () => {
      const o = createVoiceOverlay({ getMain: d.getWindow, showMain: d.showMain })
      d.slot.overlay = o
      return () => { o.release(); if (d.slot.overlay === o) d.slot.overlay = null }
    },
    shortcuts: () => {
      input = startVoiceInput({ getWindow: d.getWindow, shortcut: globalShortcut })
      return () => { input?.stop(); input = null }
    },
    ipc: () => {
      const speaker = createSpeaker({
        execFile: execFile as unknown as ExecFileFn,
        getVoice: () => getVoice().sayVoice,
        getWpm: () => getVoice().speechWpm,
        locale: app.getLocale(),
      })
      const h = d.handle
      h('voice:getSettings', () => getVoice())
      h('voice:setSettings', (patch) => {
        const cur = getVoice()
        const r = setVoice(patch, (accel) => (accel === cur.shortcut ? { ok: true } : d.quick.setShortcut(accel)))
        if (r.ok) input?.sync()
        return r.ok ? { ok: true, settings: r.settings } : { ok: false, error: r.error, settings: cur }
      })
      h('voice:pttMode', () => input?.mode() ?? 'shortcut')
      h('voice:openInputSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(INPUT_PANE) })
      h('voice:micStatus', () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'))
      h('voice:askMic', () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true))
      h('voice:openMicSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(MIC_PANE) })
      h('voice:say', (text) => speaker.say(String(text)))
      h('voice:stopSaying', () => speaker.stop())
      h('voice:listVoices', () => speaker.listVoices())
      h('voice-overlay:sync', (state) => { if (state && typeof state === 'object') d.slot.overlay?.sync(state as { active?: boolean; agentId?: string | null }) })
      h('voice-overlay:cmd', (cmd) => { if (typeof cmd === 'string') d.slot.overlay?.command(cmd) })
      return () => {
        speaker.stop()
        for (const c of CHANNELS) ipcMain.removeHandler(c)
      }
    },
  }
}
