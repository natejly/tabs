import type { CodeConfig, CodeEngineView, CodeMachinesRes } from '@boathouse/protocol'
import { codeApi } from '../plugins/claude-code/api'
import { swrCell } from './swrCell'

/**
 * What the New tab's "Start coding session" box waits on: the engines (readiness and models), the approved folders and the computers.
 * Prefetched when the app loads and kept here, so `/c` renders at once from memory (or the last saved copy after a launch) and refreshes quietly.
 * The server serves its own copy of the engines from a cache too (plugins/claude-code/startengines.ts), so a revalidation is a few ms.
 */
export const startEngines = swrCell<CodeEngineView[]>('code.engines', () => codeApi.engines(), { persist: true })
export const startConfig = swrCell<CodeConfig>('code.config', () => codeApi.config(), { persist: true })
export const startMachines = swrCell<CodeMachinesRes>('code.machines', () => codeApi.machines(), { persist: true })

const FRESH_MS = 5000 // opening the box twice in a row does not fetch twice
/** App load, window focus, a settings or computer change: refresh all three quietly. `force` skips the freshness window (a refused start). */
export function revalidateStartCoding(force = false): Promise<void> {
  const age = force ? 0 : FRESH_MS
  return Promise.all([startEngines.revalidate(age), startConfig.revalidate(age), startMachines.revalidate(age)]).then(() => undefined)
}
/** Called once the connection is up (and again on focus and on settings or computer changes). */
export const prefetchStartCoding = (): void => void revalidateStartCoding()
