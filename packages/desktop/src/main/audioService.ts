// Restarts Chromium's audio service. A microphone that went quiet (a device unplugged, a sleep, a failed Pulse context) stays quiet for new getUserMedia calls until the service
// process exits; Chromium starts a fresh one by itself. The same recovery as T3 Code's "restart audio service" (there Linux only; macOS has the same utility process).
import { app } from 'electron'
import { AUDIO_SERVICE, findAudioService } from './audioServiceLogic'

let pending: Promise<boolean> | undefined

/** SIGTERM the service and wait up to 5 s for Chromium to report it gone. Resolves false when there is none or it did not exit; concurrent calls share one wait. */
export function restartAudioService(): Promise<boolean> {
  if (pending) return pending
  const audio = findAudioService(app.getAppMetrics())
  if (!audio) return Promise.resolve(false)
  pending = new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); app.removeListener('child-process-gone', onGone); resolve(ok) }
    const onGone = (_e: unknown, d: { type: string; serviceName?: string }) => { if (d.type === 'Utility' && d.serviceName === AUDIO_SERVICE) done(true) }
    const timer = setTimeout(() => done(false), 5000)
    app.on('child-process-gone', onGone)
    try { process.kill(audio.pid, 'SIGTERM') } catch { done(false) }
  }).finally(() => { pending = undefined })
  return pending
}
