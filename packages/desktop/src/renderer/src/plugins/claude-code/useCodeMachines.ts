import type { CodeMachine } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi } from './api'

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
