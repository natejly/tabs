import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { app, globalShortcut, ipcMain, shell, systemPreferences, type BrowserWindow } from 'electron'
import type { IpcHandle } from './ipc'
import { getVoice, setVoice } from './local-settings'
import { voiceDesktop } from '../renderer/src/plugins/voice'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { createSpeaker, type ExecFileFn } from './voice'
import { startVoiceInput } from './voiceInput'
import { createAppleSttHost } from './appleStt'
import type { HoldRoute } from './commands'

const MIC_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const INPUT_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'
const CHANNELS = ['voice:getSettings', 'voice:setSettings', 'voice:pttMode', 'voice:openInputSettings', 'voice:micStatus', 'voice:askMic', 'voice:openMicSettings', 'voice:say', 'voice:sayAudio', 'voice:stopSaying', 'voice:listVoices', 'voice:appleSttOpen', 'voice:appleSttClose']

/** Voice's main-process hooks. Enable registers them; disable runs each returned unregister. */
export function voiceMainPlugin(d: {
  handle: IpcHandle
  getWindow: () => BrowserWindow | null
  quick: { setShortcut(accel: string): { ok: boolean; error?: string } }
  holdRoute?: HoldRoute
}): DesktopPlugin {
  let input: ReturnType<typeof startVoiceInput> | null = null
  return {
    ...voiceDesktop,
    shortcuts: () => {
      input = startVoiceInput({ getWindow: d.getWindow, shortcut: globalShortcut, holdRoute: d.holdRoute })
      return () => { input?.stop(); input = null }
    },
    ipc: () => {
      const speaker = createSpeaker({
        execFile: execFile as unknown as ExecFileFn,
        getVoice: () => getVoice().sayVoice,
        getWpm: () => getVoice().speechWpm,
        locale: app.getLocale(),
        tmpPath: () => join(tmpdir(), `boathouse-say-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`),
        readAndRemove: async (p) => { try { return new Uint8Array(await readFile(p)) } catch { return null } finally { void rm(p, { force: true }).catch(() => {}) } },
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
      h('voice:sayAudio', (text) => speaker.render(String(text)))
      h('voice:stopSaying', () => speaker.stop())
      h('voice:listVoices', () => speaker.listVoices())
      const apple = createAppleSttHost((e) => { const w = d.getWindow(); if (w && !w.isDestroyed()) w.webContents.send('voice:appleStt', e) })
      h('voice:appleSttOpen', () => apple.open())
      h('voice:appleSttClose', () => apple.close())
      // Raw ipcMain.on has no `handle` sender check: only the main window may feed audio to the Apple STT host.
      const onSend = (e: { sender: unknown }, kind: unknown, payload: unknown) => {
        const w = d.getWindow()
        if (!w || e.sender !== w.webContents) return
        if (kind !== 'S' && kind !== 'A' && kind !== 'C' && kind !== 'D') return
        apple.send(kind, payload instanceof Uint8Array ? payload : undefined)
      }
      ipcMain.on('voice:appleSttSend', onSend)
      return () => {
        speaker.stop()
        apple.close()
        ipcMain.removeListener('voice:appleSttSend', onSend)
        for (const c of CHANNELS) ipcMain.removeHandler(c)
      }
    },
  }
}
