import type { CodeMachine } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { nativePicker } from '../../lib/codeMachines'
import { codeApi } from './api'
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

/** The coding environments (computers) and the server's default. Refetches when the app's machine list changes (SSE `machine`), so online state stays current. */
export function useCodeMachines(): { machines: CodeMachine[]; defaultId: string; loaded: boolean; err: string | null; reload(): Promise<void> } {
  const { machines: live } = useApp()
  const [d, setD] = useState<{ machines: CodeMachine[]; defaultId: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const reload = useCallback(async () => { try { setD(await codeApi.machines()); setErr(null) } catch (e) { setErr(errText(e)) } }, [])
  const sig = live.map((m) => `${m.machineId}:${m.online}`).join()
  useEffect(() => { void reload() }, [reload, sig])
  return { machines: d?.machines ?? [], defaultId: d?.defaultId ?? '', loaded: !!d, err, reload }
}
