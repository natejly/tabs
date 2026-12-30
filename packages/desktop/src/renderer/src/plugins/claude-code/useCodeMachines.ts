import { CODE_LOCAL_MACHINE, type CodeMachine, type CodeSession } from '@tabs/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../../context'
import { nativePicker } from '../../lib/codeMachines'
import { startMachines } from '../../lib/startCoding'
import { useCell } from '../../lib/swrCell'
import { hereMachineId, isRemoteServer } from './FolderBrowser'

/** True when a session's folder is on the Mac running this app, so Finder and editor buttons (local shell) point at the right place. False for a paired computer, or any folder of a server on another computer. Unknown id = the server's own. */
export function useFilesHere(machineId?: string): boolean {
  const { machines, loaded } = useCodeMachines()
  const [env, setEnv] = useState<{ remote: boolean; here?: string } | null>(null)
  useEffect(() => { void Promise.all([isRemoteServer(), hereMachineId()]).then(([remote, here]) => setEnv({ remote, here })) }, [])
  if (!env || !loaded) return false
  const m = machines.find((x) => x.id === machineId) ?? machines.find((x) => x.server)
  return nativePicker(env.remote, m, env.here)
}

/** The same question for any session, also one a linked server runs: true only when its folder is on the computer running this app. */
export function useHereCheck(): (s: Pick<CodeSession, 'machineId' | 'peer'>) => boolean {
  const { machines, loaded } = useCodeMachines()
  const [env, setEnv] = useState<{ remote: boolean; here?: string } | null>(null)
  useEffect(() => { void Promise.all([isRemoteServer(), hereMachineId()]).then(([remote, here]) => setEnv({ remote, here })) }, [])
  return (s) => {
    if (!env || !loaded) return false
    // What a linked server runs is on this computer only when that server is this computer's own.
    const m = s.peer ? machines.find((x) => x.peerId === s.peer!.id) : !s.machineId || s.machineId === CODE_LOCAL_MACHINE ? machines.find((x) => x.server) : machines.find((x) => x.id === s.machineId)
    return nativePicker(env.remote, m, env.here)
  }
}

/** The coding environments (computers) and the server's default, from the shared start-coding cache (lib/startCoding.ts): instant when it was prefetched, refreshed quietly. Refetches when the app's machine list changes (SSE `machine`), so online state stays current. */
export function useCodeMachines(): { machines: CodeMachine[]; defaultId: string; loaded: boolean; err: string | null; reload(): Promise<void> } {
  const { machines: live } = useApp()
  const { value: d, error } = useCell(startMachines)
  const first = useRef(true)
  const sig = live.map((m) => `${m.machineId}:${m.online}`).join()
  useEffect(() => { void startMachines.revalidate(first.current ? 5000 : 0); first.current = false }, [sig])
  const reload = useCallback(() => startMachines.revalidate(), [])
  return { machines: d?.machines ?? [], defaultId: d?.defaultId ?? '', loaded: !!d, err: d ? null : error, reload }
}
