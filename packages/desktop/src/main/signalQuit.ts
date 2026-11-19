// A signal replaces Node's default terminate, so a cancelled quit must not leave `kill <pid>` unable to end the app.
export function quitOnSignal(d: { quit: () => void; exit: (code: number) => void; graceMs?: number; setTimer?: (fn: () => void, ms: number) => { unref(): unknown } }) {
  return (sig: 'SIGTERM' | 'SIGINT') => {
    d.quit()
    ;(d.setTimer ?? setTimeout)(() => d.exit(sig === 'SIGINT' ? 130 : 143), d.graceMs ?? 5000).unref()
  }
}
