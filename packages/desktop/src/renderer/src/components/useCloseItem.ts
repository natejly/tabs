import { useCallback, useRef } from 'react'
import { notifyError, useApp } from '../context'
import { closeItem } from '../lib/closeItem'

/** ⌘W, the switcher's × and the toolbar close all go through this. */
export function useCloseItem(): (id: string) => void {
  const { agents, toast } = useApp()
  const env = useRef({ agents, toast }); env.current = { agents, toast }
  return useCallback((id: string) => { void closeItem(id, env.current).catch(notifyError) }, [])
}
