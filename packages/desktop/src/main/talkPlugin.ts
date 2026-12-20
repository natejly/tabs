import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { NATURAL_WPM } from '@boathouse/protocol'
import { app, globalShortcut, shell, systemPreferences, ipcMain, type BrowserWindow } from 'electron'
import type { IpcHandle } from './ipc'
import { voiceDesktop } from '../renderer/src/plugins/voice'
import { type DesktopPlugin } from '../renderer/src/lib/pluginHost'
import { createSpeaker, type ExecFileFn } from './sayVoice'
import { startTalkInput } from './talkInput'

const MIC_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const INPUT_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'
const CHANNELS = ['talk:micStatus', 'talk:askMic', 'talk:openMicSettings', 'talk:openInputSettings', 'talk:say', 'talk:sayAudio', 'talk:stopSaying', 'talk:listVoices', 'talk:pttMode', 'talk:setPtt', 'talk:setWake']
const NAME_RE = /^[\w .()'-]{1,80}$/

/** Talk mode's main-process side: this Mac's voice (`say`), the microphone permission, and the fn and wake helpers. The renderer decides what to say and when; nothing here sends audio anywhere. */
export function talkMainPlugin(d: { handle: IpcHandle; getWindow: () => BrowserWindow | null }): DesktopPlugin {
  let input: ReturnType<typeof startTalkInput> | null = null
  return {
    ...voiceDesktop,
    shortcuts: () => {
      input = startTalkInput({ getWindow: d.getWindow, shortcut: globalShortcut })
      return () => { input?.stop(); input = null }
    },
    ipc: () => {
      let voice: string | undefined, wpm: number | undefined
      const speaker = createSpeaker({
        execFile: execFile as unknown as ExecFileFn,
        getVoice: () => voice,
        getWpm: () => wpm ?? NATURAL_WPM,
        locale: app.getLocale(),
        tmpPath: () => join(tmpdir(), `tabs-say-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`),
        readAndRemove: async (p) => { try { return new Uint8Array(await readFile(p)) } catch { return null } finally { void rm(p, { force: true }).catch(() => {}) } },
      })
      // The voice and speed ride each call (they live in the server's settings), checked here before they reach `say`.
      const pick = (o: unknown) => {
        const r = (o && typeof o === 'object' ? o : {}) as { voice?: unknown; wpm?: unknown }
        voice = typeof r.voice === 'string' && NAME_RE.test(r.voice) ? r.voice : undefined
        wpm = typeof r.wpm === 'number' ? r.wpm : undefined
      }
      const h = d.handle
      h('talk:micStatus', () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted'))
      h('talk:askMic', () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true))
      h('talk:openMicSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(MIC_PANE) })
      h('talk:openInputSettings', async () => { if (process.platform === 'darwin') await shell.openExternal(INPUT_PANE) })
      h('talk:say', (text, o) => { pick(o); return speaker.say(String(text)) })
      h('talk:sayAudio', (text, o) => { pick(o); return speaker.render(String(text)) })
      h('talk:stopSaying', () => speaker.stop())
      h('talk:listVoices', () => speaker.listVoices())
      h('talk:pttMode', () => input?.mode() ?? 'shortcut')
      h('talk:setPtt', (on) => input?.setPtt(on === true))
      h('talk:setWake', (on) => input?.setWake(on === true))
      return () => {
        speaker.stop()
        for (const c of CHANNELS) ipcMain.removeHandler(c)
      }
    },
  }
}
