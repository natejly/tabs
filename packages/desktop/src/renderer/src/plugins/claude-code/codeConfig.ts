import type { CodeConfig } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useCodeConfig } from '../coding/hooks'
import { codeApi } from './api'

const listeners = new Set<() => void>()
let chain: Promise<unknown> = Promise.resolve()

/** One setting saved on top of the latest stored config, one write at a time, so two controls never undo each other. */
export function writeCodeConfig(edit: (c: CodeConfig) => CodeConfig): Promise<CodeConfig> {
  const next = chain.then(async () => codeApi.putConfig(edit(await codeApi.config())))
  chain = next.then(() => listeners.forEach((l) => l()), () => {})
  return next
}

/** Run `fn` after any part of the page saves the coding config. */
export function useCodeSaved(fn: () => unknown): void {
  useEffect(() => { const l = () => void fn(); listeners.add(l); return () => void listeners.delete(l) }, [fn])
}

/** The coding config for one group of rows, reread after any save. */
export function useSavedConfig() {
  const { config, reload } = useCodeConfig()
  const [err, setErr] = useState<string | null>(null)
  useCodeSaved(reload)
  const save = useCallback(async (edit: (c: CodeConfig) => CodeConfig): Promise<boolean> => {
    setErr(null)
    try { await writeCodeConfig(edit); return true } catch (e) { setErr(errText(e)); await reload(); return false }
  }, [reload])
  return { config, err, save }
}
