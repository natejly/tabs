import type { BotExchange } from '@boathouse/protocol'
import { useMemo } from 'react'
import { useApp } from '../context'
import { findExchange } from './exchanges'

/** The Bot-to-Bot exchange behind a card (the sender's tool_call entry id); live, undefined until it exists. */
export function useExchange(entryId: string): BotExchange | undefined {
  const { exchanges } = useApp()
  return useMemo(() => findExchange(exchanges, entryId), [exchanges, entryId])
}
