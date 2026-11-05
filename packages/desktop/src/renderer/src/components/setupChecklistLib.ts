import type { SetupBoxStatus } from '@boathouse/protocol'
import { errText } from '../api'

export interface RowT { title: string; line: string; ok: boolean; busy?: boolean; /** a real fault (red); not-OK alone is just off or not set up (gray) */ bad?: boolean; action?: { label: string; run: () => Promise<unknown> }; progress?: { step: number; steps: number }; lines?: string[] }

export const runtimeRow = (s: SetupBoxStatus): { r: Omit<RowT, 'action'>; act?: 'start' | 'install' } => {
  const cur = s.runtimes.find((x) => x.id === s.chosen), any = s.runtimes.find((x) => x.installed)
  if (cur?.running) return { r: { title: 'Container runtime', line: `${cur.label} is running`, ok: true } }
  if (s.starting) return { r: { title: 'Container runtime', line: s.install.state === 'installing' ? 'Installing…' : 'Starting…', ok: false, busy: true } }
  if (cur?.installed || any) return { r: { title: 'Container runtime', line: s.startError ?? `${(cur ?? any)!.label} is not running`, ok: false, ...(s.startError ? { bad: true } : {}) }, act: 'start' }
  return { r: { title: 'Container runtime', line: s.install.state === 'error' ? errText(s.install.error ?? 'The install failed') : s.install.state === 'done' && s.install.how === 'download' ? 'Finish the install in the window that opened, then come back' : 'Bots need one to have a computer', ok: false, ...(s.install.state === 'error' ? { bad: true } : {}) }, act: 'install' }
}

export const rowDot = (r: Pick<RowT, 'ok' | 'busy' | 'bad'>) => r.ok ? 'ok' : r.busy ? 'working' : r.bad ? 'bad' : 'idle'
